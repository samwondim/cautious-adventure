import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { requests } from '../../src/db/schema';
import { callLegacy, cookieFrom, loginCall, createTestApp, type TestApp } from '../helpers/app';
import { addCategory, addMenuItem, addOrder, addReceipt, addRequest, setSetting } from '../helpers/seed';
import { query } from '../helpers/database';

let app: TestApp;
const ck: Record<string, string> = {};
const id: Record<string, number> = {};

async function addAndLogin(name: string, role: 'admin' | 'cashier' | 'waitress' | 'kitchen') {
  id[name] = await app.addStaff({ name, pin: '1234', role });
  ck[name] = cookieFrom((await loginCall(name, '1234')).setCookie);
}

const get = (name: string, who: string | null) => callLegacy(name, { method: 'GET', cookie: who ? ck[who]! : null });
const iso = (secondsAgo: number) => new Date(app.now().getTime() - secondsAgo * 1000).toISOString();

beforeEach(async () => {
  app = await createTestApp();
  await addAndLogin('admin', 'admin');
  await addAndLogin('cashier', 'cashier');
  await addAndLogin('netsi', 'waitress');
  await addAndLogin('addisu', 'waitress');
  await addAndLogin('kitchen', 'kitchen');
});
afterEach(() => app.cleanup());

const everyone = ['admin', 'cashier', 'netsi'] as const;

describe('authentication and roles', () => {
  it('whoami names the signed-in person and role for every role, and refuses no session', async () => {
    expect((await get('whoami', 'admin')).body).toEqual({ ok: true, role: 'admin', name: 'admin' });
    expect((await get('whoami', 'netsi')).body).toEqual({ ok: true, role: 'waitress', name: 'netsi' });
    expect((await get('whoami', 'kitchen')).body).toEqual({ ok: true, role: 'kitchen', name: 'kitchen' });
    expect(await get('whoami', null)).toMatchObject({ status: 401, body: { ok: false, error: 'not_authenticated' } });
  });

  it.each(['get_menu', 'get_orders', 'get_completed', 'get_requests', 'get_waiters', 'kds_orders', 'kds_recent', 'receipt_image'])(
    '%s needs a session',
    async (name) => {
      const res = await get(name, null);
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ ok: false, error: 'not_authenticated' });
    },
  );

  it.each(['get_menu', 'get_orders', 'get_completed', 'get_requests', 'get_waiters', 'receipt_image'])('%s is refused to the kitchen account', async (name) => {
    const res = await get(name, 'kitchen');
    expect(res).toMatchObject({ status: 403, body: { ok: false, error: 'not_allowed' } });
  });

  it('get_waiters is refused to a waitress', async () => {
    expect((await get('get_waiters', 'netsi')).body.error).toBe('not_allowed');
  });

  it('get_requests is open to a waitress, because the legacy page polls it for every role', async () => {
    expect((await get('get_requests', 'netsi')).body).toEqual({ ok: true, requests: [] });
  });

  it('kds_orders and kds_recent are open to admin, cashier and kitchen, not to a waitress', async () => {
    for (const who of ['admin', 'cashier', 'kitchen']) {
      expect((await get('kds_orders', who)).body.ok).toBe(true);
      expect((await get('kds_recent', who)).body.ok).toBe(true);
    }
    expect((await get('kds_orders', 'netsi')).body.error).toBe('not_allowed');
    expect((await get('kds_recent', 'netsi')).body.error).toBe('not_allowed');
  });

  it('read endpoints refuse POST', async () => {
    const res = await callLegacy('get_menu', { method: 'POST', cookie: ck.admin });
    expect(res).toMatchObject({ status: 405, body: { error: 'method_not_allowed' } });
  });
});

describe('get_menu', () => {
  it('lists non-deleted items by category order, then item order, then id, with the legacy flags and Birr prices', async () => {
    await addCategory(app, 'Drinks', 2, false);
    await addCategory(app, 'Chaofan', 0);
    await addCategory(app, 'Extras', 3);
    await addMenuItem(app, { name: 'Cola', category: 'Drinks', priceCents: 5000, kdsEnabled: false });
    const b = await addMenuItem(app, { name: 'Chef\'s Noodles', category: 'Chaofan', priceCents: 25050, sortOrder: 2, kdsEnabled: true, kdsColor: '#ff0000', inStock: false, showPublic: false, description: 'Spicy' });
    const a = await addMenuItem(app, { name: 'Fried Rice', category: 'Chaofan', priceCents: 18000, sortOrder: 1 });
    await addMenuItem(app, { name: 'Gone', category: 'Chaofan', deletedAt: iso(10) });
    await addMenuItem(app, { name: 'Orphan', category: 'No Such Category' });
    await addMenuItem(app, { name: 'Bag', category: 'Extras', priceCents: 3000 });

    for (const who of everyone) {
      const res = await get('get_menu', who);
      expect(res.body.ok).toBe(true);
      const items = res.body.items as Record<string, unknown>[];
      expect(items.map((i) => i.name)).toEqual(['Fried Rice', "Chef's Noodles", 'Cola', 'Bag', 'Orphan']);
      expect(items[0]).toEqual({ id: a, name: 'Fried Rice', price: 180, category: 'Chaofan', description: '', image: null, in_stock: 1, show_public: 1, kds_enabled: 0, kds_color: null });
      expect(items[1]).toEqual({ id: b, name: "Chef's Noodles", price: 250.5, category: 'Chaofan', description: 'Spicy', image: null, in_stock: 0, show_public: 0, kds_enabled: 1, kds_color: '#ff0000' });
    }
  });

  it('breaks ties inside one category and sort order by id', async () => {
    await addCategory(app, 'Chaofan', 0);
    const first = await addMenuItem(app, { name: 'B', category: 'Chaofan' });
    const second = await addMenuItem(app, { name: 'A', category: 'Chaofan' });
    const items = (await get('get_menu', 'cashier')).body.items as { id: number }[];
    expect(items.map((i) => i.id)).toEqual([first, second]);
  });
});

describe('get_orders', () => {
  beforeEach(async () => {
    await setSetting(app, 'no_receipt_names', 'Beu, Lomi');
    await setSetting(app, 'waitress_manual_order', '1');
  });

  it('returns pending orders only, oldest first, with items, receipts and the legacy field set', async () => {
    const o1 = await addOrder(app, {
      table: '9',
      createdAt: iso(125),
      waiterId: id.netsi,
      waiterName: 'netsi',
      receiptSentAt: iso(20),
      receiptSentBy: 'netsi',
      items: [
        { name: 'Pasta', priceCents: 15050, quantity: 2, kds: 'pending' },
        { name: 'Cola', priceCents: 5000, quantity: 1, kds: 'none' },
      ],
    });
    const rc = await addReceipt(app, o1, id.netsi!, 'CBE', 'rc_a.jpg');
    await addOrder(app, { table: '10', createdAt: iso(300) }); // older, listed first
    await addOrder(app, { table: '11', status: 'completed', completedAt: iso(5) });
    await addOrder(app, { table: '12', status: 'cancelled' });

    const res = await get('get_orders', 'admin');
    expect(res.body.waitress_manual).toBe(true);
    const list = res.body.orders as Record<string, unknown>[];
    expect(list.map((o) => o.table_no)).toEqual(['10', '9']);
    expect(list[1]).toEqual({
      id: o1,
      table_no: '9',
      created_at: iso(125),
      age_seconds: 125,
      source: 'manual',
      waiter_name: 'netsi',
      needs_receipt: true,
      receipt_sent_at: iso(20),
      receipt_sent_by: 'netsi',
      receipts: [{ id: rc, method: 'CBE' }],
      items: [
        { id: expect.any(Number), item_name: 'Pasta', price: 150.5, quantity: 2, kds_status: 'pending' },
        { id: expect.any(Number), item_name: 'Cola', price: 50, quantity: 1, kds_status: 'none' },
      ],
    });
    expect(list[0]).toMatchObject({ waiter_name: null, receipt_sent_at: null, receipt_sent_by: null, receipts: [] });
  });

  it('computes age_seconds from the server clock', async () => {
    await addOrder(app, { createdAt: iso(60) });
    app.advance(30);
    const orders = (await get('get_orders', 'cashier')).body.orders as { age_seconds: number }[];
    expect(orders[0]!.age_seconds).toBe(90);
  });

  it('reports waitress_manual from the setting', async () => {
    await setSetting(app, 'waitress_manual_order', '0');
    expect((await get('get_orders', 'cashier')).body.waitress_manual).toBe(false);
    await query(app.db, "delete from settings where setting_key = 'waitress_manual_order'");
    expect((await get('get_orders', 'cashier')).body.waitress_manual).toBe(false);
  });

  it('a waitress sees only the orders that carry her id; cashier and admin see all', async () => {
    const mine = await addOrder(app, { table: '9', waiterId: id.netsi, waiterName: 'netsi' });
    await addOrder(app, { table: '18', waiterId: id.addisu, waiterName: 'addisu' });
    await addOrder(app, { table: '20' }); // no waitress at all
    const ids = async (who: string) => ((await get('get_orders', who)).body.orders as { id: number }[]).map((o) => o.id);

    expect(await ids('netsi')).toEqual([mine]);
    expect(await ids('addisu')).toHaveLength(1);
    expect(await ids('admin')).toHaveLength(3);
    expect(await ids('cashier')).toHaveLength(3);
  });

  it('returns an empty list when nothing is pending', async () => {
    expect((await get('get_orders', 'admin')).body).toEqual({ ok: true, waitress_manual: true, orders: [] });
  });

  it('needs_receipt follows no_receipt_names and the payment_methods setting', async () => {
    await addOrder(app, { table: 'Lomi 8540' });
    await addOrder(app, { table: '7' });
    const need = async () => Object.fromEntries(((await get('get_orders', 'admin')).body.orders as { table_no: string; needs_receipt: boolean }[]).map((o) => [o.table_no, o.needs_receipt]));
    expect(await need()).toEqual({ 'Lomi 8540': false, '7': true });

    await setSetting(app, 'no_receipt_names', '');
    expect(await need()).toEqual({ 'Lomi 8540': true, '7': true });

    await setSetting(app, 'payment_methods', JSON.stringify([{ name: 'Cash', needs_receipt: false }]));
    expect(await need()).toEqual({ 'Lomi 8540': false, '7': false });
  });
});

describe('get_completed', () => {
  // T0 is 11:00 on 2026-12-21 in Addis. The Addis day runs 2026-12-20T21:00Z to 2026-12-21T21:00Z.
  const done = (table: string, completedAt: string, extra: { waiterId?: number; waiterName?: string } = {}) =>
    addOrder(app, { table, status: 'completed', completedAt, ...extra });

  it('returns only orders completed in the current Addis day, newest first, and is half-open at both ends', async () => {
    await done('before-midnight', '2026-12-20T20:59:59.999Z');
    const first = await done('midnight', '2026-12-20T21:00:00.000Z');
    const mid = await done('midday', '2026-12-21T09:00:00.000Z');
    await done('next-midnight', '2026-12-21T21:00:00.000Z');
    await addOrder(app, { table: 'pending', status: 'pending' });
    await addOrder(app, { table: 'cancelled', status: 'cancelled', completedAt: '2026-12-21T09:30:00.000Z' });

    const res = await get('get_completed', 'cashier');
    expect(res.body.ok).toBe(true);
    expect(res.body.orders).toEqual([
      { id: mid, table_no: 'midday', waiter_name: null, completed_at: '2026-12-21T09:00:00.000Z' },
      { id: first, table_no: 'midnight', waiter_name: null, completed_at: '2026-12-20T21:00:00.000Z' },
    ]);
  });

  it('rolls over at Addis midnight, not UTC midnight', async () => {
    await setSetting(app, 'session_limit_seconds', '86400'); // the clock jumps by hours below
    await done('late', '2026-12-21T20:30:00.000Z');
    app.clock.current = new Date('2026-12-21T20:59:00.000Z'); // 23:59 in Addis: still the 21st
    expect(((await get('get_completed', 'admin')).body.orders as unknown[]).length).toBe(1);
    app.clock.current = new Date('2026-12-21T21:01:00.000Z'); // 00:01 on the 22nd
    expect(((await get('get_completed', 'admin')).body.orders as unknown[]).length).toBe(0);
  });

  it('is scoped for a waitress', async () => {
    await done('9', '2026-12-21T07:00:00.000Z', { waiterId: id.netsi, waiterName: 'netsi' });
    await done('18', '2026-12-21T07:10:00.000Z', { waiterId: id.addisu, waiterName: 'addisu' });
    const tables = async (who: string) => ((await get('get_completed', who)).body.orders as { table_no: string }[]).map((o) => o.table_no);
    expect(await tables('netsi')).toEqual(['9']);
    expect(await tables('admin')).toEqual(['18', '9']);
  });
});

describe('get_requests, clear_request and get_waiters', () => {
  it('lists uncleared requests; clear_request removes one and is idempotent', async () => {
    const a = await addRequest(app, 'The Bill', '7');
    await addRequest(app, 'Waiter', '8', iso(30));
    expect((await get('get_requests', 'cashier')).body).toEqual({ ok: true, requests: [{ id: a, type: 'The Bill', table_no: '7' }] });

    const first = await callLegacy('clear_request', { body: { id: a }, cookie: ck.cashier });
    expect(first.body).toEqual({ ok: true });
    const stamped = (await app.db.select().from(requests).where(eq(requests.id, a)))[0]!.clearedAt;
    expect(stamped).toBe(app.now().toISOString());
    expect((await get('get_requests', 'cashier')).body.requests).toEqual([]);

    app.advance(60);
    expect((await callLegacy('clear_request', { body: { id: a }, cookie: ck.admin })).body).toEqual({ ok: true });
    expect((await app.db.select().from(requests).where(eq(requests.id, a)))[0]!.clearedAt).toBe(stamped); // not overwritten
    expect((await callLegacy('clear_request', { body: { id: 99999 }, cookie: ck.admin })).body).toEqual({ ok: true });
  });

  it('clear_request is refused to the kitchen account, checks the body, and needs the Origin header', async () => {
    const a = await addRequest(app, 'The Bill', '7');
    expect((await callLegacy('clear_request', { body: { id: a }, cookie: ck.kitchen })).body.error).toBe('not_allowed');
    expect((await callLegacy('clear_request', { body: { id: a } })).body.error).toBe('not_authenticated');
    expect((await callLegacy('clear_request', { body: { id: 'x' }, cookie: ck.admin })).body.error).toBe('invalid_request');
    expect((await callLegacy('clear_request', { body: { id: a }, cookie: ck.admin, origin: 'https://evil.example' })).body.error).toBe('bad_origin');
    expect((await get('get_requests', 'admin')).body.requests).toHaveLength(1); // nothing above cleared it
  });

  it('a waitress can clear a table request', async () => {
    const a = await addRequest(app, 'The Bill', '7');
    expect((await callLegacy('clear_request', { body: { id: a }, cookie: ck.netsi })).body).toEqual({ ok: true });
    expect((await get('get_requests', 'cashier')).body.requests).toEqual([]);
  });

  it('get_waiters lists active, non-deleted waitresses only', async () => {
    await app.addStaff({ name: 'Inactive', role: 'waitress', active: false });
    await app.addStaff({ name: 'Removed', role: 'waitress', deleted: true });
    await app.addStaff({ name: 'Cashier2', role: 'cashier' });
    for (const who of ['admin', 'cashier']) {
      expect((await get('get_waiters', who)).body).toEqual({
        ok: true,
        waiters: [
          { id: id.addisu, name: 'addisu' },
          { id: id.netsi, name: 'netsi' },
        ],
      });
    }
  });
});

describe('kds_orders', () => {
  it('lists pending orders with at least one pending kitchen item, with only pending and ready items', async () => {
    const color = await addMenuItem(app, { name: 'Noodles', category: 'Chaofan', kdsEnabled: true, kdsColor: '#aa0000' });
    const open = await addOrder(app, {
      table: '9',
      createdAt: iso(200),
      waiterName: 'netsi',
      items: [
        { name: 'Noodles', quantity: 2, kds: 'pending', sentAt: iso(150), menuItemId: color },
        { name: 'Steak', kds: 'ready', sentAt: iso(180), readyAt: iso(60) },
        { name: 'Cola', kds: 'none' },
      ],
    });
    await addOrder(app, { table: 'allready', items: [{ kds: 'ready', readyAt: iso(10) }] });
    await addOrder(app, { table: 'drinksonly', items: [{ kds: 'none' }] });
    await addOrder(app, { table: 'done', status: 'completed', completedAt: iso(1), items: [{ kds: 'pending' }] });
    await addOrder(app, { table: 'void', status: 'cancelled', items: [{ kds: 'pending' }] });

    for (const who of ['admin', 'cashier', 'kitchen']) {
      const res = await get('kds_orders', who);
      expect(res.body.orders).toEqual([
        {
          id: open,
          table_no: '9',
          created_at: iso(200),
          age_seconds: 200,
          waiter_name: 'netsi',
          items: [
            { id: expect.any(Number), item_name: 'Noodles', quantity: 2, kds_status: 'pending', kds_color: '#aa0000', wait_seconds: 150 },
            { id: expect.any(Number), item_name: 'Steak', quantity: 1, kds_status: 'ready', kds_color: null, wait_seconds: 180 },
          ],
        },
      ]);
    }
  });

  it('returns an empty list when the kitchen is idle', async () => {
    expect((await get('kds_orders', 'kitchen')).body).toEqual({ ok: true, orders: [] });
  });
});

describe('kds_recent', () => {
  const ready = (table: string, secondsAgo: number, extra: Parameters<typeof addOrder>[1] = {}) =>
    addOrder(app, { table, items: [{ name: 'Dish', kds: 'ready', readyAt: iso(secondsAgo) }, { name: 'Cola', kds: 'none' }], ...extra });

  it('lists fully ready orders from the last two hours, newest first, with can_undo, kitchen items only', async () => {
    const older = await ready('older', 3600);
    const newer = await addOrder(app, {
      table: 'newer',
      waiterName: 'netsi',
      items: [
        { name: 'A', quantity: 3, kds: 'ready', readyAt: iso(400) },
        { name: 'B', kds: 'ready', readyAt: iso(90) }, // the latest one sets ready_at
        { name: 'Cola', kds: 'none' },
      ],
    });
    const closed = await ready('closed', 1800, { status: 'completed', completedAt: iso(1000) });

    const res = await get('kds_recent', 'kitchen');
    const list = res.body.orders as Record<string, unknown>[];
    expect(list.map((o) => o.table_no)).toEqual(['newer', 'closed', 'older']);
    expect(list[0]).toEqual({
      id: newer,
      table_no: 'newer',
      waiter_name: 'netsi',
      ready_at: iso(90),
      ago_seconds: 90,
      can_undo: true,
      items: [
        { id: expect.any(Number), item_name: 'A', quantity: 3 },
        { id: expect.any(Number), item_name: 'B', quantity: 1 },
      ],
    });
    expect(list[1]).toMatchObject({ id: closed, can_undo: false });
    expect(list[2]).toMatchObject({ id: older, can_undo: true });
  });

  it('leaves out orders with an item still pending, with no kitchen item, older than 2 hours, or cancelled', async () => {
    await addOrder(app, { table: 'mixed', items: [{ kds: 'ready', readyAt: iso(10) }, { kds: 'pending' }] });
    await addOrder(app, { table: 'nokitchen', items: [{ kds: 'none' }] });
    await ready('stale', 2 * 3600 + 1);
    await ready('void', 60, { status: 'cancelled' });
    await ready('edge', 2 * 3600 - 1);
    expect(((await get('kds_recent', 'kitchen')).body.orders as { table_no: string }[]).map((o) => o.table_no)).toEqual(['edge']);
  });

  it('shows at most 30 orders', async () => {
    for (let i = 0; i < 35; i++) await ready(`t${i}`, 100 + i);
    const list = (await get('kds_recent', 'cashier')).body.orders as { table_no: string }[];
    expect(list).toHaveLength(30);
    expect(list[0]!.table_no).toBe('t0'); // the most recently ready first
  });

  it('ago_seconds grows with the server clock', async () => {
    await ready('x', 60);
    app.advance(40);
    expect(((await get('kds_recent', 'admin')).body.orders as { ago_seconds: number }[])[0]!.ago_seconds).toBe(100);
  });
});

describe('the JSON the legacy endpoints send', () => {
  // Every property the retired cashier.js and kds.js read from each response. /api/v1 reshapes these (src/server/v1/read-models.ts); the legacy endpoints stay until phase 9.
  const MENU = ['id', 'name', 'price', 'category', 'description', 'image', 'in_stock', 'show_public', 'kds_enabled', 'kds_color'];
  const ORDER = ['id', 'table_no', 'created_at', 'age_seconds', 'source', 'waiter_name', 'needs_receipt', 'receipt_sent_at', 'receipt_sent_by', 'receipts', 'items'];
  const ORDER_ITEM = ['id', 'item_name', 'price', 'quantity', 'kds_status'];
  const COMPLETED = ['id', 'table_no', 'waiter_name', 'completed_at'];
  const KDS_ORDER = ['id', 'table_no', 'created_at', 'age_seconds', 'waiter_name', 'items'];
  const KDS_ITEM = ['id', 'item_name', 'quantity', 'kds_status', 'kds_color', 'wait_seconds'];
  const RECENT = ['id', 'table_no', 'waiter_name', 'ready_at', 'ago_seconds', 'can_undo', 'items'];

  it('has exactly those fields, with the types the pages expect', async () => {
    await addCategory(app, 'Chaofan', 0);
    const m = await addMenuItem(app, { name: 'Noodles', category: 'Chaofan', kdsEnabled: true });
    const o = await addOrder(app, {
      waiterId: id.netsi,
      waiterName: 'netsi',
      createdAt: iso(50),
      items: [
        { name: 'Noodles', kds: 'pending', menuItemId: m },
        { name: 'Steak', kds: 'ready', readyAt: iso(5) },
      ],
    });
    await addReceipt(app, o, id.netsi!);
    await addOrder(app, { status: 'completed', completedAt: iso(5), waiterName: 'netsi' });
    await addOrder(app, { items: [{ kds: 'ready', readyAt: iso(5) }] });
    await addRequest(app, 'The Bill', '7');

    const first = async (name: string, key = 'orders') => ((await get(name, 'admin')).body[key] as Record<string, unknown>[])[0]!;
    const utcIso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

    const menu = await first('get_menu', 'items');
    expect(Object.keys(menu).sort()).toEqual([...MENU].sort());
    expect(typeof menu.price).toBe('number');
    for (const flag of ['in_stock', 'show_public', 'kds_enabled'] as const) expect([0, 1]).toContain(menu[flag]); // the page tests == 0 and == 1

    const order = await first('get_orders');
    expect(Object.keys(order).sort()).toEqual([...ORDER].sort());
    expect(order.created_at).toMatch(utcIso);
    expect(order.receipt_sent_at).toBeNull();
    expect(typeof order.age_seconds).toBe('number');
    expect(typeof order.needs_receipt).toBe('boolean'); // the page tests !== false
    expect(Object.keys((order.items as object[])[0]!).sort()).toEqual([...ORDER_ITEM].sort());
    expect(typeof (order.items as { price: unknown }[])[0]!.price).toBe('number');
    expect(Object.keys((order.receipts as object[])[0]!).sort()).toEqual(['id', 'method']);
    expect(typeof (await get('get_orders', 'admin')).body.waitress_manual).toBe('boolean');

    const completed = await first('get_completed');
    expect(Object.keys(completed).sort()).toEqual([...COMPLETED].sort());
    expect(completed.completed_at).toMatch(utcIso);

    expect(Object.keys(await first('get_requests', 'requests')).sort()).toEqual(['id', 'table_no', 'type']);
    expect(Object.keys(await first('get_waiters', 'waiters')).sort()).toEqual(['id', 'name']);

    const ticket = await first('kds_orders');
    expect(Object.keys(ticket).sort()).toEqual([...KDS_ORDER].sort());
    expect(ticket.created_at).toMatch(utcIso);
    expect(Object.keys((ticket.items as object[])[0]!).sort()).toEqual([...KDS_ITEM].sort());

    const recent = await first('kds_recent');
    expect(Object.keys(recent).sort()).toEqual([...RECENT].sort());
    expect(recent.ready_at).toMatch(utcIso);
    expect(typeof recent.can_undo).toBe('boolean');
    expect(Object.keys((recent.items as object[])[0]!).sort()).toEqual(['id', 'item_name', 'quantity']);
  });
});
