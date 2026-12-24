import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listBackups } from '../../src/server/domain/backup';
import { cookieFrom, createTestApp, loginCall, type TestApp } from '../helpers/app';
import { addAndLogin, post, type Person } from '../helpers/people';
import { addOrder, addReceipt, setSetting } from '../helpers/seed';
import { query } from '../helpers/database';

let app: TestApp;
let admin: Person, cashier: Person;
beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier');
});
afterEach(async () => {
  vi.restoreAllMocks();
  await app.cleanup();
});

const dir = () => path.join(app.config.storageDir, 'backups');
const lines = (file: string) =>
  readFileSync(path.join(dir(), file), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown> & { order: { id: number; items_total: string }; items: { item_name: string; price: string; quantity: number }[]; receipts: unknown[]; at: string });
const complete = (order_id: number, who = cashier) => post('complete_order', who, { order_id, payment_methods: ['Cash'], payment_amounts: [50], tip: 0 });

describe('auto-log', () => {
  it('appends one line when an order is completed, with the order, its items and its payment', async () => {
    const id = await addOrder(app, { table: 'Café 5', items: [{ name: 'Chef’s ሻይ', priceCents: 5000, quantity: 1 }] });
    expect((await complete(id)).body.ok).toBe(true);
    const [line, ...rest] = lines('autolog-2026-12.jsonl');
    expect(rest).toEqual([]);
    expect(line).toMatchObject({
      v: 1,
      at: '2026-12-21T11:00:00+03:00',
      event: 'completed',
      by: { id: cashier.id, name: 'cashier' },
      order: { id, table_no: 'Café 5', status: 'completed', payment_methods: 'Cash', payment_method_1: 'Cash', payment_amount_1: '50.00', grand_total: '50.00', completed_by_name: 'cashier' },
      items: [{ order_id: id, item_name: 'Chef’s ሻይ', price: '50.00', quantity: 1 }],
      receipts: [],
    });
  });

  it('appends one line when an order is cancelled, and includes receipt rows', async () => {
    const id = await addOrder(app);
    await addReceipt(app, id, admin.id, 'Telebirr', 'rc_20261221_080000_bbbbbbbbbbbb.jpg');
    expect((await post('delete_order', admin, { order_id: id })).body.ok).toBe(true);
    const [line] = lines('autolog-2026-12.jsonl');
    expect(line).toMatchObject({ event: 'cancelled', by: { id: admin.id, name: 'admin' }, order: { id, status: 'cancelled' } });
    expect(line!.receipts).toMatchObject([{ order_id: id, method: 'Telebirr', image_path: 'rc_20261221_080000_bbbbbbbbbbbb.jpg' }]);
  });

  it('writes nothing when the request is refused', async () => {
    await post('complete_order', cashier, { order_id: await addOrder(app), payment_methods: ['Nope'], payment_amounts: [50], tip: 0 });
    expect(() => readdirSync(dir())).toThrow();
  });

  it('records the month file once and keeps its size current', async () => {
    await complete(await addOrder(app));
    const first = await listBackups(app);
    expect(first).toMatchObject([{ kind: 'autolog', file: 'autolog-2026-12.jsonl', exists: true }]);
    await complete(await addOrder(app, { table: '6' }));
    const second = await listBackups(app);
    expect(second).toHaveLength(1);
    expect(second[0]!.sizeBytes).toBeGreaterThan(first[0]!.sizeBytes);
    expect(second[0]!.sizeBytes).toBe(readFileSync(path.join(dir(), 'autolog-2026-12.jsonl')).length);
  });

  it('switches to the next month at midnight in Addis, not in UTC', async () => {
    const at = async (iso: string) => {
      app.clock.current = new Date(iso); // earlier sessions have idled out, so log in again
      return { id: cashier.id, cookie: cookieFrom((await loginCall('cashier', '1234')).setCookie) };
    };
    await complete(await addOrder(app), await at('2026-12-31T20:30:00.000Z')); // 23:30 on the 31st in Addis
    await complete(await addOrder(app, { table: '6' }), await at('2026-12-31T21:30:00.000Z')); // 00:30 on 1 January in Addis, still December in UTC
    expect(readdirSync(dir()).sort()).toEqual(['autolog-2026-12.jsonl', 'autolog-2027-01.jsonl']);
    expect(lines('autolog-2027-01.jsonl')[0]!.at).toBe('2027-01-01T00:30:00+03:00');
    expect((await listBackups(app)).map((b) => b.file).sort()).toEqual(['autolog-2026-12.jsonl', 'autolog-2027-01.jsonl']);
  });

  it('a failing write never fails the request: the order is still completed', async () => {
    mkdirSync(app.config.storageDir, { recursive: true });
    writeFileSync(path.join(app.config.storageDir, 'backups'), 'a file where the folder should be'); // storage/backups cannot be created
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = await addOrder(app);
    expect((await complete(id)).body).toEqual({ ok: true });
    expect((await query(app.db, 'SELECT status FROM orders WHERE id = ?', id))[0]).toEqual({ status: 'completed' });
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('auto-log failed'), expect.any(String));
  });

  it('keeps every line whole when many orders close at once', async () => {
    const ids: number[] = [];
    for (let i = 0; i < 25; i++) ids.push(await addOrder(app, { table: `T${i}` }));
    const results = await Promise.all(ids.map((id) => complete(id)));
    expect(results.every((r) => r.body.ok === true)).toBe(true);
    const parsed = lines('autolog-2026-12.jsonl');
    expect(parsed.map((l) => l.order.id).sort((a, b) => a - b)).toEqual(ids);
  });

  it('gives a line enough to rebuild the order', async () => {
    await setSetting(app, 'no_receipt_names', '');
    const id = await addOrder(app, { items: [{ name: 'A', priceCents: 1000, quantity: 2 }, { name: 'B', priceCents: 3000, quantity: 1 }] });
    await post('complete_order', cashier, { order_id: id, payment_methods: ['Cash'], payment_amounts: [50], tip: 0 });
    const [line] = lines('autolog-2026-12.jsonl');
    expect(line!.items.map((i) => [i.item_name, i.price, i.quantity])).toEqual([['A', '10.00', 2], ['B', '30.00', 1]]);
    expect(line!.order.items_total).toBe('50.00');
  });
});

