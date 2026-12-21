import Database from 'better-sqlite3';
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openDb } from '../../src/db/client';
import { buildLegacySnapshot, serializeSnapshot, SECRET_SETTING_KEYS } from '../../src/server/domain/backup-format';
import { createSnapshot, listBackups } from '../../src/server/domain/backup';
import { runImport } from '../../src/server/import/run-import';
import { loadSnapshot } from '../../src/server/import/snapshot';
import { dbDailyTotals, snapshotDailyTotals, verifyImport } from '../../src/server/import/verify';
import { fixtureSnapshot, importFixture, type ImportedFixture } from '../helpers/backup-fixture';

let fx: ImportedFixture;
afterEach(() => {
  fx?.app.db.$client.close();
  if (fx) rmSync(fx.dir, { recursive: true, force: true });
});

describe('snapshot export: round trip through the importer', () => {
  it('export, re-import, verify: every check passes and the per-day totals are identical', () => {
    fx = importFixture();
    const snap = createSnapshot(fx.app, 'manual');
    const exported = loadSnapshot(snap.jsonPath); // strict zod: any column the importer does not know fails here

    const outFile = path.join(fx.dir, 'restored.db');
    const storageDir = path.join(fx.dir, 'restored-storage');
    runImport({ snapshot: exported, receiptsDir: path.join(fx.app.config.storageDir, 'receipts'), outFile, storageDir });
    const restored = openDb(outFile);
    const result = verifyImport(exported, restored, path.join(storageDir, 'receipts'));
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);
    expect(dbDailyTotals(restored)).toEqual(snapshotDailyTotals(fx.snapshot));
    expect(dbDailyTotals(restored)).toEqual(dbDailyTotals(fx.app.db));
    restored.$client.close();
  });

  it('writes the rows exactly as the legacy system did (secrets aside)', () => {
    fx = importFixture();
    const snap = createSnapshot(fx.app, 'manual');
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

  it('formats the file like the legacy one: 4-space indent, raw UTF-8, unescaped slashes, money as strings, Addis time, 0/1 flags', () => {
    fx = importFixture();
    const text = readFileSync(createSnapshot(fx.app, 'manual').jsonPath, 'utf8');
    expect(text.startsWith('{\n    "generated_at": "2026-12-21T11:00:00+03:00",\n    "tables": {\n        "orders": [\n            {\n                "id": 1,')).toBe(true);
    expect(text).toContain('"table_no": "Café ጤና/2"'); // no \u escapes, no \/
    expect(text).toContain('"item_name": "Chef’s “special” ሻይ"');
    expect(text).toContain('"payment_amount_1": "300.00"');
    expect(text).toContain('"completed_at": "2026-12-18 00:15:00"');
    expect(text).toContain('"prep_seconds": null');
    expect(text).toContain('"in_stock": 1');
    expect(text).not.toMatch(/\\u[0-9a-f]{4}/);
  });

  it('leaves out the secret settings but the server-side copy keeps them', () => {
    fx = importFixture();
    const snap = createSnapshot(fx.app, 'manual');
    const text = readFileSync(snap.jsonPath, 'utf8');
    for (const key of SECRET_SETTING_KEYS) expect(text).not.toContain(key);
    expect(text).not.toContain('scan-key-secret-value');
    expect(text).not.toContain('$2y$10$abcdefghij');
    expect(text).not.toMatch(/pin_hash|sessions|token/);
    const copy = new Database(snap.dbPath, { readonly: true });
    const keys = (copy.prepare('SELECT setting_key AS k FROM settings').all() as { k: string }[]).map((r) => r.k);
    expect(keys).toEqual(expect.arrayContaining(SECRET_SETTING_KEYS as string[]));
    copy.close();
  });

  it('can include the secrets only when asked (for files that stay on the server)', () => {
    fx = importFixture();
    const keys = (include: boolean) =>
      buildLegacySnapshot(fx.app.db, { now: new Date(), includeSecretSettings: include }).tables.settings.map((s) => s.setting_key);
    expect(keys(false)).not.toContain('scan_key');
    expect(keys(true)).toContain('scan_key');
  });

  it('keeps the data the legacy format cannot hold in the SQLite copy', () => {
    fx = importFixture();
    fx.app.db.$client.prepare("INSERT INTO order_events (order_id, kind, value_cents, at) VALUES (1, 'item_removed', 100, '2026-12-18T00:00:00.000Z')").run();
    const snap = createSnapshot(fx.app, 'manual');
    const copy = new Database(snap.dbPath, { readonly: true });
    expect(copy.prepare('SELECT count(*) AS n FROM order_events').get()).toEqual({ n: 1 });
    expect(copy.prepare('SELECT count(*) AS n FROM staff').get()).toEqual({ n: 3 });
    expect(copy.pragma('integrity_check', { simple: true })).toBe('ok');
    copy.close();
  });

  it('mirrors what the legacy system did to deleted menu items and unnamed staff', () => {
    fx = importFixture();
    const c = fx.app.db.$client;
    c.prepare("UPDATE menu_items SET deleted_at = '2026-12-19T00:00:00.000Z' WHERE id = 20").run();
    c.prepare("UPDATE orders SET cancelled_by_id = 4, cancelled_at = '2026-12-19T00:00:00.000Z' WHERE id = 4").run();
    c.prepare('UPDATE orders SET waiter_name = NULL WHERE id = 1').run(); // an ID with no name cannot be rebuilt on import
    const snap = buildLegacySnapshot(fx.app.db, { now: new Date() });
    expect(snap.tables.menu_items).toEqual([]);
    expect(snap.tables.order_items.every((i) => i.menu_item_id === null)).toBe(true);
    expect(snap.tables.orders.find((o) => o.id === 4)!.cancelled_by_id).toBeNull();
    expect(snap.tables.orders.find((o) => o.id === 1)).toMatchObject({ waiter_id: null, waiter_name: null });
    // It still imports.
    const out = path.join(fx.dir, 'again.db');
    runImport({ snapshot: JSON.parse(serializeSnapshot(snap)), receiptsDir: path.join(fx.app.config.storageDir, 'receipts'), outFile: out, storageDir: path.join(fx.dir, 's2') });
    expect(existsSync(out)).toBe(true);
  });

  it('restores a backup taken after a staff account was renamed, only with the explicit flag', () => {
    fx = importFixture();
    fx.app.db.$client.prepare("UPDATE orders SET completed_by_name = 'Elias B' WHERE id = 2").run(); // ID 4 now appears as Elias and Elias B
    const exported = JSON.parse(serializeSnapshot(buildLegacySnapshot(fx.app.db, { now: new Date() })));
    const receipts = path.join(fx.app.config.storageDir, 'receipts');
    const args = (n: string) => ({ snapshot: exported, receiptsDir: receipts, outFile: path.join(fx.dir, `${n}.db`), storageDir: path.join(fx.dir, `s-${n}`) });
    expect(() => runImport(args('strict'))).toThrow(/several names/);
    runImport({ ...args('lenient'), nameConflict: 'latest' });
    const db = new Database(path.join(fx.dir, 'lenient.db'), { readonly: true });
    expect(db.prepare('SELECT name FROM staff WHERE id = 4').get()).toEqual({ name: 'Elias B' });
    db.close();
  });
});

describe('snapshot files', () => {
  it('writes the pair into storage/backups, records one row, and lists it', () => {
    fx = importFixture();
    const snap = createSnapshot(fx.app, 'manual');
    expect(snap.jsonFile).toBe('snapshot_manual_2026-12-21_110000.json');
    expect(snap.dbFile).toBe('snapshot_manual_2026-12-21_110000.db');
    const dir = path.join(fx.app.config.storageDir, 'backups');
    expect(readdirSync(dir).sort()).toEqual([snap.dbFile, snap.jsonFile]); // no temporary file left behind
    expect(listBackups(fx.app)).toEqual([
      { id: snap.id, kind: 'snapshot', file: snap.jsonFile, sizeBytes: snap.sizeBytes, createdAt: '2026-12-21T08:00:00.000Z', exists: true, dbCopy: true },
    ]);
  });

  it('never overwrites: two snapshots in the same second get different names', () => {
    fx = importFixture();
    const a = createSnapshot(fx.app, 'manual');
    const b = createSnapshot(fx.app, 'manual');
    expect(b.jsonFile).toBe(a.jsonFile.replace('.json', '-2.json'));
    expect(listBackups(fx.app)).toHaveLength(2);
  });

  it('fails cleanly, with no half-written file and no row, when the folder cannot be written', () => {
    fx = importFixture();
    writeFileSync(path.join(fx.app.config.storageDir, 'backups'), 'a file where the folder should be');
    expect(() => createSnapshot(fx.app, 'manual')).toThrowError(expect.objectContaining({ code: 'snapshot_failed' }));
    expect(listBackups(fx.app)).toEqual([]);
  });
});
