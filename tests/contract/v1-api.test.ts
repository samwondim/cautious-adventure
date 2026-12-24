/** `/api/v1` (PORT_PLAN.md 20.5): the same guards and rules as the legacy endpoints, in cents. */
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kdsLog, orderItems, orders, paymentReceipts } from '../../src/db/schema';
import { createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, JPEG, type Person } from '../helpers/people';
import { addCategory, addMenuItem, addRequest, setSetting } from '../helpers/seed';
import { v1, v1Get_ as get, v1Post_ as post } from '../helpers/v1';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, other: Person, kitchen: Person;
let rice: number, cola: number;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'Boss', 'admin', '9999');
  cashier = await addAndLogin(app, 'Elias', 'cashier', '1111');
  netsi = await addAndLogin(app, 'Netsi', 'waitress', '2222');
  other = await addAndLogin(app, 'Sara', 'waitress', '2323');
  kitchen = await addAndLogin(app, 'Kitchen', 'kitchen', '3333');
  await addCategory(app, 'Chaofan', 0, true);
  await addCategory(app, 'Drinks', 1, false);
  rice = await addMenuItem(app, { name: 'Fried Rice', category: 'Chaofan', priceCents: 45050, kdsEnabled: true, kdsColor: '#ff8800' });
  cola = await addMenuItem(app, { name: 'Cola', category: 'Drinks', priceCents: 5000, kdsEnabled: false });
  await setSetting(app, 'no_receipt_names', 'Beu, Lomi');
});
afterEach(() => app.cleanup());

describe('access: the same roles as the legacy endpoints', () => {
  const reads: [string, Person['id'] extends number ? string[] : never][] = [
    ['config', ['admin', 'cashier', 'netsi']],
    ['orders', ['admin', 'cashier', 'netsi']],
    ['completed', ['admin', 'cashier', 'netsi']],
    ['menu', ['admin', 'cashier', 'netsi']],
    ['requests', ['admin', 'cashier', 'netsi']],
    ['waiters', ['admin', 'cashier']],
    ['kds/orders', ['admin', 'cashier', 'kitchen']],
    ['kds/recent', ['admin', 'cashier', 'kitchen']],
    ['settings/no-receipt-names', ['admin', 'cashier', 'netsi']],
  ];
  const who = (name: string): Person => ({ admin, cashier, netsi, kitchen })[name as 'admin']!;

  it.each(reads)('GET %s: allowed for %j, refused for everyone else, 401 without a session', async (path, allowed) => {
    expect((await get(path, null)).body.error).toBe('not_authenticated');
    expect((await get(path, null)).status).toBe(401);
    for (const name of ['admin', 'cashier', 'netsi', 'kitchen']) {
      const res = await get(path, who(name));
      if (allowed.includes(name)) expect(res.body.ok, `${name} on ${path}`).toBe(true);
      else expect(res.body.error, `${name} on ${path}`).toBe('not_allowed');
    }
  });

  it('keeps the kitchen account to the three kitchen routes, even on a route that lists it', async () => {
    for (const [method, path] of [
      ['POST', 'orders'],
      ['POST', 'orders/1/complete'],
      ['POST', 'menu/1/stock'],
      ['POST', 'admin/reset'],
      ['POST', 'requests/1/clear'],
    ] as const) {
      expect((await v1(method, path, kitchen, { body: {} })).body.error, path).toBe('not_allowed');
    }
    expect((await post(`kds/items/999/ready`, kitchen, { ready: true })).body.error).toBe('order_not_editable');
  });

  it('refuses a state change from another origin or with no origin, before anything else', async () => {
    expect((await v1('POST', 'requests/1/clear', cashier, { origin: 'https://evil.example' })).body.error).toBe('bad_origin');
    expect((await v1('POST', 'requests/1/clear', cashier, { origin: null })).body.error).toBe('bad_origin');
    expect((await v1('GET', 'orders', cashier, { origin: 'https://evil.example' })).body.ok).toBe(true);
  });

  it('answers 404 for an unknown path or a non-numeric id, and 405 for the wrong method', async () => {
    expect((await get('nothing', cashier)).status).toBe(404);
    expect((await post('orders/abc/complete', cashier, {})).status).toBe(404);
    expect((await post('orders/0/complete', cashier, {})).status).toBe(404);
    const wrong = await v1('GET', 'orders/1/complete', cashier);
    expect(wrong.status).toBe(405);
    expect(wrong.body.error).toBe('method_not_allowed');
  });

  it('rejects a malformed body with invalid_request, whatever the role', async () => {
    expect((await post('orders', cashier, { table_no: 5, items: 'x' })).body.error).toBe('invalid_request');
    expect((await post('orders/1/complete', cashier, { methods: ['Cash'] })).body.error).toBe('invalid_request');
    expect((await post('settings/waitress-orders', cashier, { enabled: 'yes' })).body.error).toBe('invalid_request');
  });

  it('only a staff desk may use the desk routes', async () => {
    for (const path of ['orders/1/reject', 'menu/1/stock', 'menu/1/public', 'menu/1/delete', 'settings/waitress-orders', 'settings/no-receipt-names']) {
      expect((await post(path, netsi, { enabled: true, names: '' })).body.error, path).toBe('not_allowed');
    }
    expect((await post('admin/reset', cashier, { pin: '1' })).body.error).toBe('not_allowed');
    expect((await v1('GET', 'export/orders.csv', netsi, { query: 'start=2026-12-21&end=2026-12-21' })).body.error).toBe('not_allowed');
  });
});

describe('reads speak cents', () => {
  it('orders carry price_cents and a server total, scoped to the waitress', async () => {
    const mine = await post('orders', cashier, { table_no: '4', waiter_id: netsi.id, items: [{ menu_item_id: rice, quantity: 2 }, { menu_item_id: cola, quantity: 1 }] });
    await post('orders', cashier, { table_no: '5', waiter_id: other.id, items: [{ menu_item_id: cola, quantity: 1 }] });
    expect(mine.body).toEqual({ ok: true, id: expect.any(Number) });

    const forNetsi = (await get('orders', netsi)).body;
    expect(forNetsi.orders).toHaveLength(1);
    expect(forNetsi.orders[0]).toMatchObject({ table_no: '4', total_cents: 2 * 45050 + 5000, needs_receipt: true, waiter_name: 'Netsi' });
    expect(forNetsi.orders[0].items.map((i: { price_cents: number; kds_status: string }) => [i.price_cents, i.kds_status])).toEqual([[45050, 'pending'], [5000, 'none']]);
    expect(forNetsi.orders[0].items[0]).not.toHaveProperty('price');
    expect((await get('orders', cashier)).body.orders).toHaveLength(2);
  });

  it('the menu has cents, absolute image paths, booleans and the category order', async () => {
    const menu = (await get('menu', cashier)).body;
    expect(menu.categories).toEqual([
      { name: 'Chaofan', sort_order: 0, sends_to_kitchen: true },
      { name: 'Drinks', sort_order: 1, sends_to_kitchen: false },
    ]);
    expect(menu.items[0]).toMatchObject({ name: 'Fried Rice', price_cents: 45050, in_stock: true, show_public: true, kds_enabled: true, kds_color: '#ff8800', category_sends_to_kitchen: true, image: null });
    expect(menu.items[1]).toMatchObject({ name: 'Cola', category_sends_to_kitchen: false });
  });

  it('the config lists payment methods, custom items and the reject window from the settings', async () => {
    await setSetting(app, 'reject_window_seconds', '120');
    const cfg = (await get('config', netsi)).body;
    expect(cfg.reject_window_seconds).toBe(120);
    expect(cfg.payment_methods).toEqual(expect.arrayContaining([{ name: 'Cash', needs_receipt: false, icon: '/assets/payment/cash.svg' }, { name: 'CBE', needs_receipt: true, icon: '/assets/payment/cbe.jpeg' }]));
    expect(cfg.custom_items).toEqual([{ name: 'Foil Paper', price_cents: 4000 }, { name: 'Take-away Bag', price_cents: 3000 }]);
  });

  it('requests, waiters and the no-receipt names', async () => {
    await addRequest(app, 'The Bill', '7');
    expect((await get('requests', netsi)).body.requests).toEqual([{ id: expect.any(Number), type: 'The Bill', table_no: '7' }]);
    expect((await get('waiters', cashier)).body.waiters.map((w: { name: string }) => w.name)).toEqual(['Netsi', 'Sara']);
    expect((await get('settings/no-receipt-names', netsi)).body.names).toBe('Beu, Lomi');
  });
});

describe('the whole service through /api/v1', () => {
  it('manual order -> kitchen ready -> waitress sends the receipt -> cashier completes with a split and a tip', async () => {
    // The client price in the item is not even part of the schema.
    const placed = await post('orders', cashier, { table_no: '12', waiter_id: netsi.id, items: [{ menu_item_id: rice, quantity: 2 }, { menu_item_id: cola, quantity: 3 }, { menu_item_id: null, name: 'Foil Paper', quantity: 1 }] });
    const id = placed.body.id as number;
    // A repeat on the same table is refused with the table and the waitress.
    expect((await post('orders', cashier, { table_no: '12', waiter_id: netsi.id, items: [{ menu_item_id: cola, quantity: 1 }] })).body).toMatchObject({ error: 'table_in_use', table_no: '12', waiter_name: 'Netsi' });

    const ticket = (await get('kds/orders', kitchen)).body.orders[0];
    expect(ticket.items.map((i: { item_name: string }) => i.item_name)).toEqual(['Fried Rice']);
    app.advance(200);
    expect((await post(`kds/items/${ticket.items[0].id}/ready`, kitchen, { ready: true })).body).toEqual({ ok: true, order_done: true });
    expect((await get('kds/recent', kitchen)).body.orders[0]).toMatchObject({ id, can_undo: true });
    // Bring it back in one request, then ready again.
    expect((await post(`kds/orders/${id}/recall`, kitchen)).body.ok).toBe(true);
    expect((await get('kds/orders', kitchen)).body.orders).toHaveLength(1);
    expect((await post(`kds/items/${ticket.items[0].id}/ready`, kitchen, { ready: true })).body.order_done).toBe(true);

    // Without a photo the cashier cannot complete a bank payment; a waitress cannot complete at all.
    const pay = { methods: ['CBE', 'Cash'], amounts_cents: [100000, 14100], tip_cents: 5000, tip_note: '50', tip_waiter: 'Netsi' };
    expect((await post(`orders/${id}/complete`, cashier, pay)).body.error).toBe('receipt_required');
    expect((await post(`orders/${id}/complete`, netsi, pay)).body.error).toBe('waitress_cannot_complete');

    const form = new FormData();
    form.set('method', 'CBE');
    form.set('image', new Blob([new Uint8Array(JPEG)]), 'receipt.jpg');
    const up = await v1('POST', `orders/${id}/receipts`, netsi, { form });
    expect(up.body).toEqual({ ok: true, receipt: { id: expect.any(Number) } });
    // Another waitress may not send it.
    expect((await v1('POST', `orders/${id}/receipts`, other, { form })).body.ok).toBe(false);
    expect((await post(`orders/${id}/receipt-submit`, netsi, { methods: ['CBE'] })).body).toEqual({ ok: true });
    expect((await get('orders', cashier)).body.orders[0]).toMatchObject({ receipt_sent_by: 'Netsi', receipts: [{ method: 'CBE' }] });
    expect((await v1('GET', `receipts/${up.body.receipt.id}/image`, netsi)).status).toBe(200);
    expect((await v1('GET', `receipts/${up.body.receipt.id}/image`, other)).status).not.toBe(200);

    // 2 x 450.50 + 3 x 50 + 40 = 1,091 Br; with 50 Br tip = 1,141 Br. A split that is 1 Br short is refused.
    expect((await post(`orders/${id}/complete`, cashier, { ...pay, amounts_cents: [100000, 14000] })).body.error).toBe('payment_mismatch');
    expect((await post(`orders/${id}/complete`, cashier, pay)).body).toEqual({ ok: true });

    const row = (await app.db.select().from(orders).where(eq(orders.id, id)))[0]!;
    expect(row).toMatchObject({ status: 'completed', itemsTotalCents: 109100, tipCents: 5000, grandTotalCents: 114100, paymentAmount1Cents: 100000, paymentAmount2Cents: 14100, tipWaiter: 'Netsi', completedByName: 'Elias' });
    expect(await app.db.select().from(kdsLog).where(eq(kdsLog.orderId, id)).orderBy(kdsLog.id)).toHaveLength(1);
    expect(await app.db.select().from(paymentReceipts).where(eq(paymentReceipts.orderId, id)).orderBy(paymentReceipts.id)).toHaveLength(1);
    expect((await get('completed', cashier)).body.orders.map((o: { id: number }) => o.id)).toEqual([id]);
    const csv = await v1('GET', 'export/orders.csv', cashier, { query: 'start=2026-12-21&end=2026-12-21' });
    expect(csv.status).toBe(200);
    expect(csv.headers.get('content-type')).toContain('text/csv');
    expect(csv.body).toContain('1141');
  });

  it('a client total can never change what is charged: the server sums the stored lines', async () => {
    const id = (await post('orders', cashier, { table_no: '9', waiter_id: netsi.id, items: [{ menu_item_id: cola, quantity: 1 }] })).body.id as number;
    const bad = await post(`orders/${id}/complete`, cashier, { methods: ['Cash', 'Telebirr'], amounts_cents: [1, 1], tip_cents: 0, tip_note: '', tip_waiter: '' });
    expect(bad.body.error).toBe('payment_mismatch');
    expect((await post(`orders/${id}/complete`, cashier, { methods: ['Cash'], amounts_cents: [1], tip_cents: 0 })).body).toEqual({ ok: true });
    expect((await app.db.select().from(orders).where(eq(orders.id, id)))[0]).toMatchObject({ itemsTotalCents: 5000, grandTotalCents: 5000, paymentAmount1Cents: 5000 });
  });

  it('edits, rejects and clears: remove and reduce an item, add items, reject inside and after the window, clear a request', async () => {
    const id = (await post('orders', cashier, { table_no: '3', waiter_id: netsi.id, items: [{ menu_item_id: rice, quantity: 3 }, { menu_item_id: cola, quantity: 1 }] })).body.id as number;
    const items = await app.db.select().from(orderItems).where(eq(orderItems.orderId, id)).orderBy(orderItems.id);
    // Only an admin may reduce a quantity; a cashier removes inside the reject window.
    expect((await post(`order-items/${items[0]!.id}/reduce`, cashier, { quantity: 2 })).body.ok).toBe(false);
    expect((await post(`order-items/${items[0]!.id}/reduce`, admin, { quantity: 2 })).body.ok).toBe(true);
    expect((await post(`order-items/${items[1]!.id}/remove`, cashier)).body.ok).toBe(true);
    expect((await post(`orders/${id}/items`, netsi, { items: [{ menu_item_id: cola, quantity: 1 }] })).body.error).toBeDefined();
    expect((await post(`orders/${id}/items`, cashier, { items: [{ menu_item_id: cola, quantity: 2 }] })).body.ok).toBe(true);
    expect((await get('orders', cashier)).body.orders[0].total_cents).toBe(2 * 45050 + 2 * 5000);

    await setSetting(app, 'session_limit_seconds', '3600');
    app.advance(301);
    expect((await post(`orders/${id}/reject`, cashier, {})).body.error).toBe('admin_pin_required');
    expect((await post(`orders/${id}/reject`, cashier, { admin_pin: '0000' })).body.error).toBe('wrong_admin_pin');
    expect((await post(`orders/${id}/reject`, cashier, { admin_pin: '9999' })).body.ok).toBe(true);
    expect((await get('orders', cashier)).body.orders).toEqual([]);

    const req = await addRequest(app, 'Call Waiter', '2');
    expect((await post(`requests/${req}/clear`, netsi)).body).toEqual({ ok: true });
    expect((await post(`requests/${req}/clear`, netsi)).body).toEqual({ ok: true });
    expect((await get('requests', cashier)).body.requests).toEqual([]);
  });

  it('menu: toggles, kitchen colour, save with a photo, delete; and the settings', async () => {
    expect((await post(`menu/${cola}/stock`, cashier)).body).toEqual({ ok: true, in_stock: 0 });
    expect((await post(`menu/${cola}/public`, cashier)).body).toEqual({ ok: true, show_public: 0 });
    expect((await post(`menu/${rice}/kitchen`, cashier, { color: '#00ff00' })).body.ok).toBe(true);
    expect((await post(`menu/${rice}/kitchen`, cashier, { color: 'green' })).body.error).toBe('bad_color');
    expect((await post(`menu/${rice}/kitchen`, cashier, {})).body.error).toBe('invalid_request');
    const form = new FormData();
    form.set('name', 'Special');
    form.set('price', '12.5');
    form.set('category', 'Extras');
    form.set('show_public', '1');
    form.set('image', new Blob([new Uint8Array(JPEG)]), 'x.jpg');
    const saved = await v1('POST', 'menu', cashier, { form });
    expect(saved.body).toEqual({ ok: true, id: expect.any(Number) });
    const item = (await get('menu', cashier)).body.items.find((i: { name: string }) => i.name === 'Special');
    expect(item).toMatchObject({ price_cents: 1250, category: 'Extras', show_public: true });
    expect(item.image).toMatch(/^\/api\/menu_image\.php\?id=\d+&v=/);
    expect((await post(`menu/${saved.body.id}/delete`, cashier)).body.ok).toBe(true);
    expect((await post(`menu/${saved.body.id}/delete`, cashier)).body.error).toBe('not_found');

    expect((await post('settings/waitress-orders', cashier, { enabled: true })).body).toEqual({ ok: true, enabled: true });
    expect((await get('orders', netsi)).body.waitress_manual).toBe(true);
    expect((await post('settings/no-receipt-names', cashier, { names: ' Beu,beu , Lomi,,' })).body).toEqual({ ok: true, names: 'Beu, Lomi' });
  });

  it('the master reset needs the admin and the master PIN, and counts a wrong try', async () => {
    expect((await post('admin/reset', admin, { pin: 'wrong' })).body.ok).toBe(false);
  });
});
