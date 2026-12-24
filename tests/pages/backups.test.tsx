import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { backups } from '../../src/db/schema';
import { createSnapshot } from '../../src/server/domain/backup';
import { openBackupFile, storageUsage } from '../../src/server/domain/backup-files';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';
import { addAndLogin, type Person } from '../helpers/people';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);
// The download button refreshes the page through the router, which does not exist when a page is rendered in a test.
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => ({ refresh: vi.fn() }) }));

import BackupsPage from '../../app/(staff)/admin/backups/page';
import { GET as downloadBackup } from '../../app/api/admin/backups/[id]/route';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
});
afterEach(() => app.cleanup());

const dir = () => path.join(app.config.storageDir, 'backups');

describe('/admin/backups', () => {
  it('needs a session and the Super Admin role', async () => {
    expect(await redirectOf(() => BackupsPage())).toBe('/login?next=%2Fadmin%2Fbackups');
    for (const role of ['cashier', 'waitress'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      expect(text(await html(await BackupsPage()))).toContain('Not allowed');
    }
    resetRequest();
    await signInAs(app, 'Cook', 'kitchen');
    expect(await redirectOf(() => BackupsPage())).toBe('/kds');
  });

  it('says there are no backups yet, with the download button and the disk use', async () => {
    await signInAs(app, 'Boss', 'admin');
    const markup = await html(await BackupsPage());
    const plain = text(markup);
    expect(plain).toContain('No backups yet. One is created automatically the next time an order is completed or cancelled.');
    expect(plain).toContain('Download backup');
    expect(plain).toContain('Disk use of storage');
    expect(plain).toContain('0 B');
    expect(plain).toContain('kept forever');
  });

  it('lists snapshots and auto-log files with type, time, size and a download link by row id', async () => {
    await signInAs(app, 'Boss', 'admin');
    const snap = await createSnapshot(app, 'manual');
    mkdirSync(dir(), { recursive: true });
    writeFileSync(path.join(dir(), 'autolog-2026-12.jsonl'), '{"a":1}\n');
    const row = (await app.db.insert(backups).values({ kind: 'autolog', file: 'autolog-2026-12.jsonl', sizeBytes: 8, createdAt: '2026-12-21T08:00:00.000Z' }).returning({ id: backups.id }))[0];
    const markup = await html(await BackupsPage());
    const plain = text(markup);
    expect(plain).toContain(snap.jsonFile);
    expect(plain).toContain('Snapshot');
    expect(plain).toContain('Auto-log');
    expect(markup).toContain(`href="/api/admin/backups/${snap.id}"`);
    expect(markup).toContain(`href="/api/admin/backups/${row!.id}"`);
    expect(markup).toContain(`aria-label="Download ${snap.jsonFile}"`);
    expect(markup).not.toContain('.db"'); // the database copy is not offered
  });

  it('marks a row whose file is gone and offers no link for it', async () => {
    await signInAs(app, 'Boss', 'admin');
    const gone = (await app.db.insert(backups).values({ kind: 'snapshot', file: 'snapshot_manual_2026-01-01_000000.json', sizeBytes: 10 }).returning({ id: backups.id }))[0];
    const markup = await html(await BackupsPage());
    expect(text(markup)).toContain('File missing');
    expect(markup).not.toContain(`/api/admin/backups/${gone!.id}`);
  });
});

describe('GET /api/admin/backups/:id', () => {
  let admin: Person, cashier: Person, waitress: Person, kitchen: Person;
  beforeEach(async () => {
    admin = await addAndLogin(app, 'admin', 'admin');
    cashier = await addAndLogin(app, 'cashier', 'cashier', '2345');
    waitress = await addAndLogin(app, 'waitress', 'waitress', '3456');
    kitchen = await addAndLogin(app, 'kitchen', 'kitchen', '4567');
  });
  const get = async (id: string, who: Person | null) =>
    downloadBackup(new Request(`http://localhost:3000/api/admin/backups/${id}`, { headers: { host: 'localhost:3000', ...(who ? { cookie: who.cookie } : {}) } }), { params: Promise.resolve({ id }) });

  it('is for the admin only', async () => {
    const snap = await createSnapshot(app, 'manual');
    expect((await get(String(snap.id), null)).status).toBe(401);
    for (const who of [cashier, waitress, kitchen]) expect((await get(String(snap.id), who)).status).toBe(403);
    expect((await get(String(snap.id), admin)).status).toBe(200);
  });

  it('streams exactly the stored file as an attachment', async () => {
    const snap = await createSnapshot(app, 'manual');
    const res = await get(String(snap.id), admin);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe(`attachment; filename="${snap.jsonFile}"`);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.text();
    expect(Buffer.byteLength(body)).toBe(snap.sizeBytes);
    expect(JSON.parse(body)).toHaveProperty('tables');
  });

  it('serves an auto-log file as newline-delimited JSON', async () => {
    mkdirSync(dir(), { recursive: true });
    writeFileSync(path.join(dir(), 'autolog-2026-12.jsonl'), '{"a":1}\n');
    const row = (await app.db.insert(backups).values({ kind: 'autolog', file: 'autolog-2026-12.jsonl', sizeBytes: 8 }).returning({ id: backups.id }))[0];
    const res = await get(String(row!.id), admin);
    expect(res.headers.get('content-type')).toContain('application/x-ndjson');
    expect(await res.text()).toBe('{"a":1}\n');
  });

  it('finds the file only through its row: no path from the request, and unsafe stored names are refused', async () => {
    for (const bad of ['../../etc/passwd', '..%2F..%2Fetc%2Fpasswd', 'snapshot_manual_2026-12-21_110000.json', '0', '-1', '1.5', 'abc', '99999']) {
      const res = await get(bad, admin);
      expect(res.status, bad).toBe(404);
      expect(await res.json()).toEqual({ ok: false, error: 'not_found' });
    }
    // A row whose stored name is not a plain name is never opened, even if the file exists outside the folder.
    mkdirSync(dir(), { recursive: true });
    writeFileSync(path.join(app.config.storageDir, 'secret.json'), '{"secret":true}');
    for (const file of ['../secret.json', '..\\secret.json', '/etc/passwd', 'a/b.json', 'snapshot x.json', 'snapshot_manual.db', 'notes.txt', '.hidden.json']) {
      const row = (await app.db.insert(backups).values({ kind: 'snapshot', file, sizeBytes: 1 }).returning({ id: backups.id }))[0];
      const res = await get(String(row!.id), admin);
      expect(res.status, file).toBe(404);
      expect(await openBackupFile(app, row!.id)).toEqual({ ok: false, error: 'not_found' });
    }
  });

  it('answers not_found for a row whose file was deleted', async () => {
    const row = (await app.db.insert(backups).values({ kind: 'snapshot', file: 'snapshot_manual_2026-01-01_000000.json', sizeBytes: 10 }).returning({ id: backups.id }))[0];
    expect((await get(String(row!.id), admin)).status).toBe(404);
  });
});

describe('storageUsage', () => {
  it('adds up receipt photos, menu photos and backups, and reports free disk space', () => {
    const root = app.config.storageDir;
    for (const sub of ['receipts', 'menu', 'backups']) mkdirSync(path.join(root, sub), { recursive: true });
    writeFileSync(path.join(root, 'receipts', 'rc_a.jpg'), Buffer.alloc(1000));
    writeFileSync(path.join(root, 'receipts', 'rc_b.jpg'), Buffer.alloc(500));
    writeFileSync(path.join(root, 'menu', 'm.jpg'), Buffer.alloc(200));
    writeFileSync(path.join(root, 'backups', 'x.json'), Buffer.alloc(30));
    const usage = storageUsage(app);
    expect(usage).toMatchObject({ receiptsBytes: 1500, menuBytes: 200, backupsBytes: 30, totalBytes: 1730, receiptFiles: 2 });
    expect(usage.freeBytes === null || usage.freeBytes > 0).toBe(true);
  });

  it('is zero for a storage folder that does not exist yet', () => {
    expect(storageUsage(app)).toMatchObject({ totalBytes: 0, receiptFiles: 0 });
  });
});
