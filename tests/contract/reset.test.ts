import bcrypt from 'bcryptjs';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { legacySnapshot } from '../../src/server/import/snapshot';
import { createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, post, type Person } from '../helpers/people';
import { addOrder, addReceipt, addRequest, setSetting } from '../helpers/seed';

const MASTER = '7391';
let app: TestApp;
let admin: Person, cashier: Person, waitress: Person, kitchen: Person;

beforeEach(async () => {
  app = createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier', '2345');
  waitress = await addAndLogin(app, 'waitress', 'waitress', '3456');
  kitchen = await addAndLogin(app, 'kitchen', 'kitchen', '4567');
  setSetting(app, 'master_reset_pin_hash', bcrypt.hashSync(MASTER, 4));
});
afterEach(() => app.cleanup());

const count = (table: string) => (app.db.$client.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
const backupsDir = () => path.join(app.config.storageDir, 'backups');
const receiptsDir = () => path.join(app.config.storageDir, 'receipts');

/** Two orders (one with a receipt photo on disk), a request, a kitchen log row and an order event. */
function seedData() {
  const a = addOrder(app, { status: 'completed', completedAt: '2026-12-21T07:00:00.000Z' });
  const b = addOrder(app, { table: '6' });
  mkdirSync(receiptsDir(), { recursive: true });
  addReceipt(app, a, admin.id, 'CBE', 'rc_20261221_070000_aaaaaaaaaaaa.jpg');
  app.db.$client.prepare("UPDATE payment_receipts SET captured_by_name = 'admin'").run();
  writeFileSync(path.join(receiptsDir(), 'rc_20261221_070000_aaaaaaaaaaaa.jpg'), 'jpeg-bytes');
  writeFileSync(path.join(receiptsDir(), 'rc_20261220_070000_unrelated0000.jpg'), 'not in the database');
  addRequest(app, 'The Bill', '6');
  app.db.$client.prepare("INSERT INTO order_events (order_id, kind, value_cents, at) VALUES (?, 'item_removed', 100, '2026-12-21T07:00:00.000Z')").run(b);
  app.db.$client.prepare("INSERT INTO kds_log (order_id, order_item_id, menu_item_id, table_no, item_name, quantity, sent_at, ready_at, ready_by) VALUES (?, 1, 1, '6', 'X', 1, '2026-12-21T07:00:00.000Z', '2026-12-21T07:05:00.000Z', 'Kitchen')").run(a);
}

describe('reset: who and how', () => {
  it('is for admins only', async () => {
    seedData();
    expect((await post('reset', null, { pin: MASTER })).status).toBe(401);
    for (const who of [cashier, waitress, kitchen]) expect((await post('reset', who, { pin: MASTER })).body).toEqual({ ok: false, error: 'not_allowed' });
    expect(count('orders')).toBe(2);
  });

  it('needs a PIN', async () => {
    seedData();
    expect((await post('reset', admin, {})).body).toEqual({ ok: false, error: 'admin_pin_required' });
    expect((await post('reset', admin, { pin: '  ' })).body).toEqual({ ok: false, error: 'admin_pin_required' });
    expect(count('orders')).toBe(2);
  });

  it('refuses a malformed body', async () => {
    expect((await post('reset', admin, { pin: { a: 1 } })).body).toEqual({ ok: false, error: 'invalid_request' });
  });

  it('refuses a wrong PIN, and the admin account password is not the master PIN', async () => {
    seedData();
    expect((await post('reset', admin, { pin: '0000' })).body).toEqual({ ok: false, error: 'wrong_admin_pin' });
    expect((await post('reset', admin, { pin: '1234' })).body).toEqual({ ok: false, error: 'wrong_admin_pin' }); // the admin's own login PIN
    expect(count('orders')).toBe(2);
    expect(existsSync(backupsDir())).toBe(false); // refused before any snapshot
  });

  it('says so when no master PIN is set', async () => {
    seedData();
    app.db.$client.prepare("DELETE FROM settings WHERE setting_key = 'master_reset_pin_hash'").run();
    const res = await post('reset', admin, { pin: MASTER });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ ok: false, error: 'reset_not_configured', message: expect.stringContaining('set-master-pin') });
    expect(count('orders')).toBe(2);
  });

  it('locks the admin out after five wrong tries, and the right PIN no longer works while locked', async () => {
    seedData();
    for (let i = 0; i < 5; i++) expect((await post('reset', admin, { pin: '0000' })).body.error).toBe('wrong_admin_pin');
    const locked = await post('reset', admin, { pin: MASTER });
    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ ok: false, error: 'too_many_attempts', retry_after_seconds: expect.any(Number) });
    expect(locked.headers.get('retry-after')).not.toBeNull();
    expect(count('orders')).toBe(2);
  });

  it('counts tries per admin, so one admin cannot lock another', async () => {
    seedData();
    const other = await addAndLogin(app, 'admin2', 'admin', '5678');
    for (let i = 0; i < 5; i++) await post('reset', admin, { pin: '0000' });
    expect((await post('reset', admin, { pin: MASTER })).body.error).toBe('too_many_attempts');
    expect((await post('reset', other, { pin: MASTER })).body.ok).toBe(true);
  });

  it('a right PIN clears the earlier wrong tries', async () => {
    for (let i = 0; i < 4; i++) await post('reset', admin, { pin: '0000' });
    expect((await post('reset', admin, { pin: MASTER })).body.ok).toBe(true);
    for (let i = 0; i < 4; i++) expect((await post('reset', admin, { pin: '0000' })).body.error).toBe('wrong_admin_pin');
  });
});

describe('reset: what it does', () => {
  it('takes a snapshot first, then wipes orders, items, events, requests and receipts and moves the photos', async () => {
    seedData();
    const res = await post('reset', admin, { pin: MASTER });
    expect(res.body).toMatchObject({
      ok: true,
      snapshot: 'snapshot_reset_2026-12-21_110000.json',
      deleted: { orders: 2, order_items: 2, order_events: 1, payment_receipts: 1, requests: 1 },
      receipts_moved: 1,
      receipts_not_moved: 0,
      receipts_folder: 'receipts-reset-2026-12-21_110000',
    });
    for (const t of ['orders', 'order_items', 'order_events', 'requests', 'payment_receipts']) expect(count(t)).toBe(0);

    // The snapshot is on disk, recorded, and holds what was wiped.
    const snap = legacySnapshot.parse(JSON.parse(readFileSync(path.join(backupsDir(), 'snapshot_reset_2026-12-21_110000.json'), 'utf8')));
    expect(snap.tables.orders).toHaveLength(2);
    expect(snap.tables.payment_receipts).toHaveLength(1);
    expect(existsSync(path.join(backupsDir(), 'snapshot_reset_2026-12-21_110000.db'))).toBe(true);
    expect(app.db.$client.prepare("SELECT kind, file FROM backups WHERE kind = 'snapshot'").all()).toEqual([{ kind: 'snapshot', file: 'snapshot_reset_2026-12-21_110000.json' }]);

    // Photos moved, not deleted; a file no row points at stays where it was.
    const moved = path.join(backupsDir(), 'receipts-reset-2026-12-21_110000');
    expect(readdirSync(moved)).toEqual(['rc_20261221_070000_aaaaaaaaaaaa.jpg']);
    expect(readFileSync(path.join(moved, 'rc_20261221_070000_aaaaaaaaaaaa.jpg'), 'utf8')).toBe('jpeg-bytes');
    expect(readdirSync(receiptsDir())).toEqual(['rc_20261220_070000_unrelated0000.jpg']);
  });

  it('keeps the kitchen log, menu, settings and staff', async () => {
    seedData();
    await post('reset', admin, { pin: MASTER });
    expect(count('kds_log')).toBe(1);
    expect(count('staff')).toBe(4);
    expect(app.db.$client.prepare("SELECT count(*) AS n FROM settings WHERE setting_key = 'master_reset_pin_hash'").get()).toEqual({ n: 1 });
    // Sessions survive: the admin is still logged in.
    expect((await post('reset', admin, { pin: MASTER })).body.ok).toBe(true);
  });

  it('writes a log line naming who did it and where the snapshot went', async () => {
    seedData();
    await post('reset', admin, { pin: MASTER });
    const lines = readFileSync(path.join(backupsDir(), 'reset-log.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(lines).toEqual([
      expect.objectContaining({
        v: 1,
        at: '2026-12-21T11:00:00+03:00',
        event: 'master_reset',
        by: { id: admin.id, name: 'admin' },
        snapshot: 'snapshot_reset_2026-12-21_110000.json',
        deleted: expect.objectContaining({ orders: 2 }),
      }),
    ]);
    expect(JSON.stringify(lines)).not.toContain(MASTER);
  });

  it('works on an empty system', async () => {
    const res = await post('reset', admin, { pin: MASTER });
    expect(res.body).toMatchObject({ ok: true, deleted: { orders: 0 }, receipts_moved: 0, receipts_folder: null });
  });

  it('snapshot failure means nothing is deleted', async () => {
    seedData();
    writeFileSync(backupsDir(), 'a file where the folder should be'); // storage/backups cannot be created
    const res = await post('reset', admin, { pin: MASTER });
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ ok: false, error: 'snapshot_failed', message: expect.any(String) });
    expect(count('orders')).toBe(2);
    expect(count('payment_receipts')).toBe(1);
    expect(count('requests')).toBe(1);
    expect(readdirSync(receiptsDir())).toHaveLength(2); // photos untouched
    expect(count('backups')).toBe(0);
  });

  it('a photo that is already missing is counted, not fatal', async () => {
    seedData();
    app.db.$client.prepare("UPDATE payment_receipts SET image_path = 'rc_gone.jpg'").run();
    const res = await post('reset', admin, { pin: MASTER });
    expect(res.body).toMatchObject({ ok: true, receipts_moved: 0, receipts_not_moved: 1 });
    expect(count('orders')).toBe(0);
  });

  it('the auto-log written before the reset stays', async () => {
    const id = addOrder(app);
    await post('complete_order', cashier, { order_id: id, payment_methods: ['Cash'], payment_amounts: [50], tip: 0 });
    await post('reset', admin, { pin: MASTER });
    expect(readFileSync(path.join(backupsDir(), 'autolog-2026-12.jsonl'), 'utf8').split('\n').filter(Boolean)).toHaveLength(1);
  });
});
