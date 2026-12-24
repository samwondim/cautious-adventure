import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';
import { listBackups } from '../../src/server/domain/backup';
import { runImport } from '../../src/server/import/run-import';
import { legacySnapshot } from '../../src/server/import/snapshot';
import { verifyImport } from '../../src/server/import/verify';
import { callLegacyRaw, createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, type Person } from '../helpers/people';
import { addMenuItem, addOrder, addReceipt, setSetting } from '../helpers/seed';
import { createTestSchema, query } from '../helpers/database';

let app: TestApp;
let admin: Person, cashier: Person, waitress: Person, kitchen: Person;
beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier', '2345');
  waitress = await addAndLogin(app, 'waitress', 'waitress', '3456');
  kitchen = await addAndLogin(app, 'kitchen', 'kitchen', '4567');
});
afterEach(() => app.cleanup());

const download = (who: Person | null, query = 'action=now', method: 'GET' | 'POST' = 'GET') =>
  callLegacyRaw('backup_download', { method, cookie: who?.cookie ?? null, query });

describe('backup_download', () => {
  it('is for admins only', async () => {
    expect((await download(null)).status).toBe(401);
    for (const who of [cashier, waitress, kitchen]) {
      const res = await download(who);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ ok: false, error: 'not_allowed' });
    }
    expect(await listBackups(app)).toEqual([]);
  });

  it('only answers GET', async () => {
    expect((await download(admin, 'action=now', 'POST')).status).toBe(405);
  });

  it('rejects an unknown action', async () => {
    const res = await download(admin, 'action=zip');
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: 'invalid_request' });
  });

  it('streams a fresh snapshot as an attachment named like the legacy file, and records it', async () => {
    await addOrder(app, { status: 'completed', completedAt: '2026-12-21T07:00:00.000Z' });
    const res = await download(admin);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="snapshot_manual_2026-12-21_110000.json"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(Number(res.headers.get('content-length'))).toBe(Buffer.byteLength(body));

    const dir = path.join(app.config.storageDir, 'backups');
    expect(readFileSync(path.join(dir, 'snapshot_manual_2026-12-21_110000.json'), 'utf8')).toBe(body);
    expect(existsSync(path.join(dir, 'snapshot_manual_2026-12-21_110000.db'))).toBe(true);
    expect(readdirSync(dir).filter((f) => f.endsWith('.tmp') || f.startsWith('.'))).toEqual([]);
    expect(await listBackups(app)).toMatchObject([{ kind: 'snapshot', file: 'snapshot_manual_2026-12-21_110000.json', sizeBytes: Buffer.byteLength(body), dbCopy: true }]);
    expect(await query(app.db, 'SELECT kind, file, size_bytes, created_at FROM backups')).toEqual([
      { kind: 'snapshot', file: 'snapshot_manual_2026-12-21_110000.json', size_bytes: Buffer.byteLength(body), created_at: '2026-12-21T08:00:00.000Z' },
    ]);
    expect(legacySnapshot.parse(JSON.parse(body)).tables.orders).toHaveLength(1);
  });

  it('never puts PIN hashes, sessions or the secret settings in the download', async () => {
    await setSetting(app, 'master_reset_pin_hash', '$2y$10$masterhashmasterhashmasterhashmasterhashmasterhash12');
    await setSetting(app, 'scan_key', 'scan-key-secret-value');
    const body = await (await download(admin)).text();
    expect(body).not.toContain('master_reset_pin_hash');
    expect(body).not.toContain('scan_key');
    expect(body).not.toContain('scan-key-secret-value');
    expect(body).not.toMatch(/\$2[abxy]\$/); // no bcrypt hash of any kind
    expect(body).not.toMatch(/pin_hash|last_seen|expires_at|"sessions"/);
  });

  it('writes a new file each time', async () => {
    await download(admin);
    app.advance(1);
    await download(admin);
    expect((await listBackups(app)).map((b) => b.file).sort()).toEqual(['snapshot_manual_2026-12-21_110000.json', 'snapshot_manual_2026-12-21_110001.json']);
  });

  it('fails with snapshot_failed, not a half file, when the backups folder is not writable', async () => {
    mkdirSync(app.config.storageDir, { recursive: true });
    writeFileSync(path.join(app.config.storageDir, 'backups'), 'a file where the folder should be');
    const res = await download(admin);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, error: 'snapshot_failed', message: expect.stringContaining('nothing was changed') });
    expect(await listBackups(app)).toEqual([]);
  });

  it('is rewritten from the legacy URL outside api/', async () => {
    const rewrites = (await nextConfig.rewrites!()) as { source: string; destination: string }[];
    expect(rewrites).toContainEqual({ source: '/backup_download.php', destination: '/api/legacy/backup_download' });
  });
});

describe('restore procedure: a downloaded backup re-imports and passes verify-import', () => {
  it('imports the downloaded file into a new database', async () => {
    const menu = await addMenuItem(app, { name: 'Chaofan', category: 'Chaofan', priceCents: 39000 });
    const order = await addOrder(app, { status: 'completed', completedAt: '2026-12-21T07:00:00.000Z', createdAt: '2026-12-21T06:00:00.000Z', waiterId: admin.id, waiterName: 'admin', items: [{ name: 'Chaofan', priceCents: 39000, menuItemId: menu }] });
    await query(app.db, "UPDATE orders SET completed_by_id = ?, completed_by_name = 'admin', payment_method_1 = 'Cash', payment_amount_1_cents = 39000, payment_methods = 'Cash' WHERE id = ?", admin.id, order);
    await addReceipt(app, order, admin.id, 'CBE', 'rc_20261221_070000_aaaaaaaaaaaa.jpg');
    await query(app.db, "UPDATE payment_receipts SET captured_by_name = 'admin'");
    const receipts = path.join(app.config.storageDir, 'receipts');
    mkdirSync(receipts, { recursive: true });
    writeFileSync(path.join(receipts, 'rc_20261221_070000_aaaaaaaaaaaa.jpg'), 'jpeg');

    const file = path.join(mkdtempSync(path.join(tmpdir(), 'origin-restore-')), 'downloaded.json');
    writeFileSync(file, await (await download(admin)).text());
    const snapshot = legacySnapshot.parse(JSON.parse(readFileSync(file, 'utf8')));

    const dir = path.dirname(file);
    const restored = await createTestSchema({ migrate: false });
    try {
      await runImport({ snapshot, receiptsDir: receipts, db: restored.db, storageDir: path.join(dir, 'storage') });
      const result = await verifyImport(snapshot, restored.db, path.join(dir, 'storage', 'receipts'));
      expect(result.checks.filter((c) => !c.ok)).toEqual([]);
      expect((await query(restored.db, 'SELECT count(*) AS n FROM orders'))[0]).toEqual({ n: 1 });
    } finally {
      await restored.drop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
