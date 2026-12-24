import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '../../src/db/client';
import { buildLegacySnapshot, serializeSnapshot, SECRET_SETTING_KEYS } from '../../src/server/domain/backup-format';
import { createSnapshot, listBackups } from '../../src/server/domain/backup';
import { runImport } from '../../src/server/import/run-import';
import { loadSnapshot } from '../../src/server/import/snapshot';
import { dbDailyTotals, snapshotDailyTotals, verifyImport } from '../../src/server/import/verify';
import { fixtureSnapshot, importFixture, type ImportedFixture } from '../helpers/backup-fixture';
import { createTestSchema, query, restoreCopy, type TestSchema } from '../helpers/database';

let fx: ImportedFixture;
let schemas: TestSchema[];
beforeEach(() => {
  schemas = [];
});
afterEach(async () => {
  for (const schema of schemas) await schema.drop();
  await fx?.cleanup();
});

/** Another empty database to import into. */
async function target(): Promise<Db> {
  const schema = await createTestSchema({ migrate: false });
  schemas.push(schema);
  return schema.db;
}

describe('snapshot export: round trip through the importer', () => {
  it('export, re-import, verify: every check passes and the per-day totals are identical', async () => {
    fx = await importFixture();
    const snap = await createSnapshot(fx.app, 'manual');
    const exported = loadSnapshot(snap.jsonPath); // strict zod: any column the importer does not know fails here

    const restored = await target();
    const storageDir = path.join(fx.dir, 'restored-storage');
    await runImport({ snapshot: exported, receiptsDir: path.join(fx.app.config.storageDir, 'receipts'), db: restored, storageDir });
    const result = await verifyImport(exported, restored, path.join(storageDir, 'receipts'));
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);
    expect(await dbDailyTotals(restored)).toEqual(snapshotDailyTotals(fx.snapshot));
    expect(await dbDailyTotals(restored)).toEqual(await dbDailyTotals(fx.app.db));
  });

  it('writes the rows exactly as the legacy system did (secrets aside)', async () => {
    fx = await importFixture();
    const snap = await createSnapshot(fx.app, 'manual');
    const exported = JSON.parse(readFileSync(snap.jsonPath, 'utf8')) as ReturnType<typeof fixtureSnapshot>;
    const original = fixtureSnapshot();
    expect(exported.tables.orders).toEqual(original.tables.orders);
    expect(exported.tables.order_items).toEqual(original.tables.order_items);
    expect(exported.tables.menu_items).toEqual(original.tables.menu_items);
    expect(exported.tables.kds_log).toEqual(original.tables.kds_log);
    expect(exported.tables.payment_receipts).toEqual(original.tables.payment_receipts);
    expect(exported.tables.requests).toEqual(original.tables.requests);
    // The importer adds defaults for the new settings; the secrets are not exported.
    const keys = exported.tables.settings.map((s) => s.setting_key);
    expect(keys).toEqual([...keys].sort());
    expect(keys).toEqual(expect.arrayContaining(['no_receipt_names', 'session_limit_seconds', 'payment_methods']));
    expect(exported.generated_at).toBe('2026-12-21T11:00:00+03:00');
  });

  it('formats the file like the legacy one: 4-space indent, raw UTF-8, unescaped slashes, money as strings, Addis time, 0/1 flags', async () => {
    fx = await importFixture();
    const text = readFileSync((await createSnapshot(fx.app, 'manual')).jsonPath, 'utf8');
    expect(text.startsWith('{\n    "generated_at": "2026-12-21T11:00:00+03:00",\n    "tables": {\n        "orders": [\n            {\n                "id": 1,')).toBe(true);
    expect(text).toContain('"table_no": "Café ጤና/2"'); // no \u escapes, no \/
    expect(text).toContain('"item_name": "Chef’s “special” ሻይ"');
    expect(text).toContain('"payment_amount_1": "300.00"');
    expect(text).toContain('"completed_at": "2026-12-18 00:15:00"');
    expect(text).toContain('"prep_seconds": null');
    expect(text).toContain('"in_stock": 1');
    expect(text).not.toMatch(/\\u[0-9a-f]{4}/);
  });

  it('leaves out the secret settings but the server-side copy keeps them', async () => {
    fx = await importFixture();
    const snap = await createSnapshot(fx.app, 'manual');
    const text = readFileSync(snap.jsonPath, 'utf8');
    for (const key of SECRET_SETTING_KEYS) expect(text).not.toContain(key);
    expect(text).not.toContain('scan-key-secret-value');
    expect(text).not.toContain('$2y$10$abcdefghij');
    expect(text).not.toMatch(/pin_hash|sessions|token/);
    await restoreCopy(fx.app.db, snap.dbPath);
    const keys = (await query<{ k: string }>(fx.app.db, 'SELECT setting_key AS k FROM settings')).map((r) => r.k);
    expect(keys).toEqual(expect.arrayContaining(SECRET_SETTING_KEYS as string[]));
  });

  it('can include the secrets only when asked (for files that stay on the server)', async () => {
    fx = await importFixture();
    const keys = async (include: boolean) =>
      (await buildLegacySnapshot(fx.app.db, { now: new Date(), includeSecretSettings: include })).tables.settings.map((s) => s.setting_key);
    expect(await keys(false)).not.toContain('scan_key');
    expect(await keys(true)).toContain('scan_key');
  });

  it('keeps the data the legacy format cannot hold in the database copy', async () => {
    fx = await importFixture();
    await query(fx.app.db, "INSERT INTO order_events (order_id, kind, value_cents, at) VALUES (1, 'item_removed', 100, '2026-12-18T00:00:00.000Z')");
    const snap = await createSnapshot(fx.app, 'manual');
    await restoreCopy(fx.app.db, snap.dbPath);
    expect((await query(fx.app.db, 'SELECT count(*) AS n FROM order_events'))[0]).toEqual({ n: 1 });
    expect((await query(fx.app.db, 'SELECT count(*) AS n FROM staff'))[0]).toEqual({ n: 3 });
    expect((await query(fx.app.db, 'SELECT count(*) AS n FROM orders'))[0]).toEqual({ n: 4 });
  });

  it('mirrors what the legacy system did to deleted menu items and unnamed staff', async () => {
    fx = await importFixture();
    await query(fx.app.db, "UPDATE menu_items SET deleted_at = '2026-12-19T00:00:00.000Z' WHERE id = 20");
    await query(fx.app.db, "UPDATE orders SET cancelled_by_id = 4, cancelled_at = '2026-12-19T00:00:00.000Z' WHERE id = 4");
    await query(fx.app.db, 'UPDATE orders SET waiter_name = NULL WHERE id = 1'); // an ID with no name cannot be rebuilt on import
    const snap = await buildLegacySnapshot(fx.app.db, { now: new Date() });
    expect(snap.tables.menu_items).toEqual([]);
    expect(snap.tables.order_items.every((i) => i.menu_item_id === null)).toBe(true);
    expect(snap.tables.orders.find((o) => o.id === 4)!.cancelled_by_id).toBeNull();
    expect(snap.tables.orders.find((o) => o.id === 1)).toMatchObject({ waiter_id: null, waiter_name: null });
    // It still imports.
    const again = await target();
    await runImport({ snapshot: JSON.parse(serializeSnapshot(snap)), receiptsDir: path.join(fx.app.config.storageDir, 'receipts'), db: again, storageDir: path.join(fx.dir, 's2') });
    expect((await query(again, 'SELECT count(*) AS n FROM orders'))[0]).toEqual({ n: 4 });
  });

  it('restores a backup taken after a staff account was renamed, only with the explicit flag', async () => {
    fx = await importFixture();
    await query(fx.app.db, "UPDATE orders SET completed_by_name = 'Elias B' WHERE id = 2"); // ID 4 now appears as Elias and Elias B
    const exported = JSON.parse(serializeSnapshot(await buildLegacySnapshot(fx.app.db, { now: new Date() })));
    const receipts = path.join(fx.app.config.storageDir, 'receipts');
    const args = async (n: string) => ({ snapshot: exported, receiptsDir: receipts, db: await target(), storageDir: path.join(fx.dir, `s-${n}`) });
    await expect(runImport(await args('strict'))).rejects.toThrow(/several names/);
    const lenient = await args('lenient');
    await runImport({ ...lenient, nameConflict: 'latest' });
    expect((await query(lenient.db, 'SELECT name FROM staff WHERE id = 4'))[0]).toEqual({ name: 'Elias B' });
  });
});

describe('snapshot files', () => {
  it('writes the pair into storage/backups, records one row, and lists it', async () => {
    fx = await importFixture();
    const snap = await createSnapshot(fx.app, 'manual');
    expect(snap.jsonFile).toBe('snapshot_manual_2026-12-21_110000.json');
    expect(snap.dbFile).toBe('snapshot_manual_2026-12-21_110000.db');
    const dir = path.join(fx.app.config.storageDir, 'backups');
    expect(readdirSync(dir).sort()).toEqual([snap.dbFile, snap.jsonFile]); // no temporary file left behind
    expect(await listBackups(fx.app)).toEqual([
      { id: snap.id, kind: 'snapshot', file: snap.jsonFile, sizeBytes: snap.sizeBytes, createdAt: '2026-12-21T08:00:00.000Z', exists: true, dbCopy: true },
    ]);
  });

  it('never overwrites: two snapshots in the same second get different names', async () => {
    fx = await importFixture();
    const a = await createSnapshot(fx.app, 'manual');
    const b = await createSnapshot(fx.app, 'manual');
    expect(b.jsonFile).toBe(a.jsonFile.replace('.json', '-2.json'));
    expect(await listBackups(fx.app)).toHaveLength(2);
  });

  it('gives snapshots asked for at the same moment different names', async () => {
    fx = await importFixture();
    const [a, b] = await Promise.all([createSnapshot(fx.app, 'manual'), createSnapshot(fx.app, 'manual')]);
    expect(new Set([a.jsonFile, b.jsonFile]).size).toBe(2);
    expect(await listBackups(fx.app)).toHaveLength(2);
  });

  it('fails cleanly when pg_dump cannot run', async () => {
    fx = await importFixture();
    const saved = process.env.PG_DUMP;
    process.env.PG_DUMP = path.join(fx.dir, 'no-such-program');
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await expect(createSnapshot(fx.app, 'manual')).rejects.toThrowError(expect.objectContaining({ code: 'snapshot_failed' }));
    } finally {
      quiet.mockRestore();
      if (saved === undefined) delete process.env.PG_DUMP;
      else process.env.PG_DUMP = saved;
    }
    expect(readdirSync(path.join(fx.app.config.storageDir, 'backups'))).toEqual([]);
    expect(await listBackups(fx.app)).toEqual([]);
  });

  it('fails cleanly, with no half-written file and no row, when the folder cannot be written', async () => {
    fx = await importFixture();
    writeFileSync(path.join(fx.app.config.storageDir, 'backups'), 'a file where the folder should be');
    await expect(createSnapshot(fx.app, 'manual')).rejects.toThrowError(expect.objectContaining({ code: 'snapshot_failed' }));
    expect(await listBackups(fx.app)).toEqual([]);
  });
});
