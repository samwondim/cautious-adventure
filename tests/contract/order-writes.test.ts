import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orderEvents, orderItems, orders, staff } from '../../src/db/schema';
import { cookieFrom, createTestApp, loginCall, T0, type TestApp } from '../helpers/app';
import { addAndLogin, post, type Person } from '../helpers/people';
import { addCategory, addMenuItem, addOrder, addReceipt, setSetting } from '../helpers/seed';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, addisu: Person, kitchen: Person;
let rice: number, soda: number, noodles: number;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin', '1111');
  cashier = await addAndLogin(app, 'cashier', 'cashier', '2222');
  netsi = await addAndLogin(app, 'netsi', 'waitress', '3333');
  addisu = await addAndLogin(app, 'addisu', 'waitress', '4444');
  kitchen = await addAndLogin(app, 'kitchen', 'kitchen', '5555');
  await setSetting(app, 'waitress_manual_order', '1');
  await addCategory(app, 'Chaofan', 0, true);
  await addCategory(app, 'Drinks', 1, false);
  rice = await addMenuItem(app, { name: 'Fried Rice', category: 'Chaofan', priceCents: 18000, kdsEnabled: true });
  soda = await addMenuItem(app, { name: 'Soft Drink', category: 'Drinks', priceCents: 5000, kdsEnabled: true }); // category vetoes the kitchen
  noodles = await addMenuItem(app, { name: 'Noodles', category: 'Chaofan', priceCents: 25050, kdsEnabled: false });
});
afterEach(() => app.cleanup());

const line = (id: number | null, quantity = 1, extra: Record<string, unknown> = {}) => ({ menu_item_id: id, name: 'x', price: 1, quantity, ...extra });
const order = async (id: number) => (await app.db.select().from(orders).where(eq(orders.id, id)))[0]!;
const itemsOf = async (id: number) => await app.db.select().from(orderItems).where(eq(orderItems.orderId, id)).orderBy(orderItems.id);
const secondsAgo = (s: number) => new Date(app.now().getTime() - s * 1000).toISOString();

describe('manual_order', () => {
  it('needs a session and refuses the kitchen account', async () => {
    expect((await post('manual_order', null, {})).body.error).toBe('not_authenticated');
    expect((await post('manual_order', kitchen, { table_no: '1', items: [line(rice)] })).body.error).toBe('not_allowed');
  });

  it('takes prices and names from the database and ignores what the client sends', async () => {
    const res = await post('manual_order', cashier, { table_no: ' 7 ', waiter_id: netsi.id, items: [line(rice, 2, { name: 'Free Rice', price: 0.01 }), line(soda, 1, { price: 999 })] });
    expect(res.body.ok).toBe(true);
    const o = await order(res.body.id as number);
    expect(o).toMatchObject({ tableNo: '7', status: 'pending', source: 'manual', waiterId: netsi.id, waiterName: 'netsi', itemsTotalCents: 41000, grandTotalCents: 41000 });
    expect(o.createdAt).toBe(T0.toISOString());
    expect((await itemsOf(o.id)).map((i) => [i.itemName, i.priceCents, i.quantity, i.menuItemId])).toEqual([
      ['Fried Rice', 18000, 2, rice],
      ['Soft Drink', 5000, 1, soda],
    ]);
  });

  it('sends an item to the kitchen only when the item and its category both do', async () => {
    const res = await post('manual_order', admin, { table_no: '1', waiter_id: netsi.id, items: [line(rice), line(soda), line(noodles)] });
    expect((await itemsOf(res.body.id as number)).map((i) => [i.itemName, i.kdsStatus, i.kdsSentAt])).toEqual([
      ['Fried Rice', 'pending', T0.toISOString()],
      ['Soft Drink', 'none', T0.toISOString()],
      ['Noodles', 'none', T0.toISOString()],
    ]);
  });

  it('merges duplicate lines', async () => {
    const res = await post('manual_order', admin, { table_no: '1', waiter_id: netsi.id, items: [line(rice, 2), line(rice, 3), line(null, 1, { name: 'foil paper' }), line(null, 1, { name: 'Foil  Paper ' })] });
    expect((await itemsOf(res.body.id as number)).map((i) => [i.itemName, i.quantity])).toEqual([['Fried Rice', 5], ['Foil Paper', 2]]);
  });

  it('prices custom lines from the custom_items setting, whatever the client says', async () => {
    const res = await post('manual_order', cashier, { table_no: '1', waiter_id: netsi.id, items: [line(null, 2, { name: 'FOIL PAPER', price: 1 }), line(null, 1, { name: 'Take-away Bag', price: 99999 })] });
    const rows = await itemsOf(res.body.id as number);
    expect(rows.map((i) => [i.itemName, i.priceCents, i.menuItemId, i.kdsStatus])).toEqual([
      ['Foil Paper', 4000, null, 'none'],
      ['Take-away Bag', 3000, null, 'none'],
    ]);
    expect((await order(res.body.id as number)).itemsTotalCents).toBe(11000);
  });

  it.each([
    ['an unknown menu item', () => [line(9999)]],
    ['a custom line not in the setting', () => [line(null, 1, { name: 'Gold Plate' })]],
    ['a custom line with no name', () => [line(null, 1, { name: '  ' })]],
    ['quantity 0', () => [line(rice, 0)]],
    ['quantity 100', () => [line(rice, 100)]],
    ['a fractional quantity', () => [line(rice, 1.5)]],
    ['a merged quantity above 99', () => [line(rice, 60), line(rice, 60)]],
    ['a line that is not an object', () => ['rice']],
    ['a menu_item_id of 0', () => [line(0)]],
  ])('refuses %s with invalid_item', async (_label, items) => {
    const res = await post('manual_order', admin, { table_no: '1', waiter_id: netsi.id, items: items() });
    expect(res).toMatchObject({ status: 400, body: { ok: false, error: 'invalid_item' } });
  });

  it('refuses a deleted item and an out-of-stock item with invalid_item', async () => {
    const gone = await addMenuItem(app, { name: 'Gone', category: 'Chaofan', deletedAt: T0.toISOString() });
    const out = await addMenuItem(app, { name: 'Out', category: 'Chaofan', inStock: false });
    for (const id of [gone, out]) {
      expect((await post('manual_order', admin, { table_no: '1', waiter_id: netsi.id, items: [line(id)] })).body.error).toBe('invalid_item');
    }
    expect(await app.db.select().from(orders).orderBy(orders.id)).toHaveLength(0);
  });

  it('answers empty_cart for no items', async () => {
    expect((await post('manual_order', admin, { table_no: '1', waiter_id: netsi.id, items: [] })).body.error).toBe('empty_cart');
  });

  it('requires a table of 1 to 50 characters, trimmed', async () => {
    for (const table_no of ['', '   ', 'x'.repeat(51)]) {
      expect((await post('manual_order', admin, { table_no, waiter_id: netsi.id, items: [line(rice)] })).body.error).toBe('table_required');
    }
    expect((await post('manual_order', admin, { waiter_id: netsi.id, items: [line(rice)] })).body.error).toBe('invalid_request');
    expect((await post('manual_order', admin, { table_no: 'x'.repeat(50), waiter_id: netsi.id, items: [line(rice)] })).body.ok).toBe(true);
  });

  it('refuses a table that already has a pending order, ignoring case and spaces, and names the waitress', async () => {
    await addOrder(app, { table: 'Lomi 8824', waiterId: addisu.id, waiterName: 'addisu' });
    const res = await post('manual_order', cashier, { table_no: '  LOMI 8824 ', waiter_id: netsi.id, items: [line(rice)] });
    expect(res).toMatchObject({ status: 400, body: { ok: false, error: 'table_in_use', table_no: 'Lomi 8824', waiter_name: 'addisu' } });
  });

  it('lets a table be used again once its order is completed or cancelled', async () => {
    await addOrder(app, { table: '5', status: 'completed' });
    await addOrder(app, { table: '6', status: 'cancelled' });
    for (const t of ['5', '6']) expect((await post('manual_order', admin, { table_no: t, waiter_id: netsi.id, items: [line(rice)] })).body.ok).toBe(true);
  });

  describe('waiter', () => {
    it('is required from admin and cashier while a waitress is active', async () => {
      for (const who of [admin, cashier]) {
        expect((await post('manual_order', who, { table_no: '1', waiter_id: 0, items: [line(rice)] })).body.error).toBe('waiter_required');
        expect((await post('manual_order', who, { table_no: '1', items: [line(rice)] })).body.error).toBe('waiter_required');
      }
    });

    it('must be an active waitress', async () => {
      const inactive = await app.addStaff({ name: 'old', role: 'waitress', active: false });
      const deleted = await app.addStaff({ name: 'gone', role: 'waitress', deleted: true });
      for (const waiter_id of [inactive, deleted, cashier.id, 9999]) {
        expect((await post('manual_order', admin, { table_no: '1', waiter_id, items: [line(rice)] })).body.error).toBe('waiter_invalid');
      }
    });

    it('may be left out when no waitress is active', async () => {
      await app.db.update(staff).set({ active: false }).where(eq(staff.role, 'waitress'));
      const res = await post('manual_order', cashier, { table_no: '1', waiter_id: 0, items: [line(rice)] });
      expect(res.body.ok).toBe(true);
      expect(await order(res.body.id as number)).toMatchObject({ waiterId: null, waiterName: null });
    });

    it('is always the waitress herself when she places the order', async () => {
      const res = await post('manual_order', netsi, { table_no: '1', waiter_id: addisu.id, items: [line(rice)] });
      expect(await order(res.body.id as number)).toMatchObject({ waiterId: netsi.id, waiterName: 'netsi' });
    });

    it('is refused to a waitress while waitress ordering is off', async () => {
      await setSetting(app, 'waitress_manual_order', '0');
      expect(await post('manual_order', netsi, { table_no: '1', items: [line(rice)] })).toMatchObject({ status: 400, body: { error: 'waitress_cannot_order' } });
      await setSetting(app, 'waitress_manual_order', '');
      expect((await post('manual_order', netsi, { table_no: '1', items: [line(rice)] })).body.error).toBe('waitress_cannot_order');
    });
  });
});

describe('update_order add_items', () => {
  const add = (who: Person, order_id: number, items: unknown[]) => post('update_order', who, { action: 'add_items', order_id, items });

  it('adds server-priced lines as new rows and recomputes the totals, for admin and cashier', async () => {
    const id = await addOrder(app, { waiterId: netsi.id, waiterName: 'netsi', items: [{ name: 'Fried Rice', priceCents: 18000, quantity: 1, menuItemId: rice, kds: 'ready' }] });
    for (const who of [admin, cashier]) expect((await add(who, id, [line(rice, 1, { price: 1 }), line(soda, 2, { price: 1 })])).body).toEqual({ ok: true });
    const rows = await itemsOf(id);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({ kdsStatus: 'ready' }); // the cooked line is untouched
    expect(rows.slice(1).map((r) => [r.itemName, r.priceCents, r.kdsStatus])).toEqual([
      ['Fried Rice', 18000, 'pending'],
      ['Soft Drink', 5000, 'none'],
      ['Fried Rice', 18000, 'pending'],
      ['Soft Drink', 5000, 'none'],
    ]);
    expect(await order(id)).toMatchObject({ itemsTotalCents: 18000 + 2 * (18000 + 10000), grandTotalCents: 18000 + 2 * (18000 + 10000) });
  });

  it('validates the lines like manual_order', async () => {
    const id = await addOrder(app);
    expect((await add(admin, id, [])).body.error).toBe('empty_cart');
    expect((await add(admin, id, [line(9999)])).body.error).toBe('invalid_item');
    expect(await itemsOf(id)).toHaveLength(1);
  });

  it('refuses a completed, cancelled or unknown order with order_not_editable', async () => {
    const done = await addOrder(app, { status: 'completed' });
    const gone = await addOrder(app, { status: 'cancelled', table: '9' });
    for (const id of [done, gone, 9999]) expect((await add(admin, id, [line(rice)])).body.error).toBe('order_not_editable');
  });

  it('lets a waitress add to her own order only, and only while waitress ordering is on', async () => {
    const mine = await addOrder(app, { waiterId: netsi.id, waiterName: 'netsi' });
    const theirs = await addOrder(app, { table: '8', waiterId: addisu.id, waiterName: 'addisu' });
    expect((await add(netsi, mine, [line(rice)])).body.ok).toBe(true);
    expect((await add(netsi, theirs, [line(rice)])).body.error).toBe('not_allowed');
    await setSetting(app, 'waitress_manual_order', '0');
    expect((await add(netsi, mine, [line(rice)])).body.error).toBe('not_allowed');
  });

  it('refuses the kitchen account and rejects an unknown action', async () => {
    expect((await add(kitchen, await addOrder(app), [line(rice)])).body.error).toBe('not_allowed');
    expect((await post('update_order', admin, { action: 'explode', order_id: 1 })).body.error).toBe('invalid_request');
  });
});

describe('update_order remove_item', () => {
  const remove = (who: Person, order_item_id: number) => post('update_order', who, { action: 'remove_item', order_item_id });
  const seed = async (createdSecondsAgo: number) => {
    const id = await addOrder(app, { createdAt: secondsAgo(createdSecondsAgo), items: [{ name: 'Fried Rice', priceCents: 18000, quantity: 2 }, { name: 'Cola', priceCents: 5000, quantity: 1 }] });
    return { id, items: await itemsOf(id) };
  };

  it('lets the admin remove an item at any age, records the event and recomputes the totals', async () => {
    const { id, items } = await seed(86_400);
    expect((await remove(admin, items[0]!.id)).body).toEqual({ ok: true });
    expect(await order(id)).toMatchObject({ status: 'pending', itemsTotalCents: 5000, grandTotalCents: 5000 });
    expect(await app.db.select().from(orderEvents).orderBy(orderEvents.id)).toEqual([
      expect.objectContaining({ orderId: id, orderItemId: items[0]!.id, kind: 'item_removed', itemName: 'Fried Rice', quantity: 2, valueCents: 36000, staffId: admin.id }),
    ]);
  });

  it('lets a cashier remove an item up to 300 seconds after the order was placed, by the server clock', async () => {
    const early = await seed(299);
    expect((await remove(cashier, early.items[0]!.id)).body.ok).toBe(true);
    const late = await seed(301);
    expect(await remove(cashier, late.items[0]!.id)).toMatchObject({ status: 400, body: { ok: false, error: 'admin_required' } });
    expect(await itemsOf(late.id)).toHaveLength(2);
    expect(await app.db.select().from(orderEvents).orderBy(orderEvents.id)).toHaveLength(1);
  });

  it('uses the reject_window_seconds setting', async () => {
    await setSetting(app, 'reject_window_seconds', '60');
    expect((await remove(cashier, (await seed(61)).items[0]!.id)).body.error).toBe('admin_required');
    expect((await remove(cashier, (await seed(59)).items[0]!.id)).body.ok).toBe(true);
  });

  it('is not allowed for a waitress', async () => {
    expect((await remove(netsi, (await seed(10)).items[0]!.id)).body.error).toBe('not_allowed');
  });

  it('keeps the order pending when its last item is removed', async () => {
    const id = await addOrder(app, { items: [{}] });
    expect((await remove(admin, (await itemsOf(id))[0]!.id)).body.ok).toBe(true);
    expect(await order(id)).toMatchObject({ status: 'pending', itemsTotalCents: 0, grandTotalCents: 0 });
    expect(await itemsOf(id)).toHaveLength(0);
  });

  it('answers order_not_editable for an unknown item or a closed order', async () => {
    expect((await remove(admin, 9999)).body.error).toBe('order_not_editable');
    const done = await addOrder(app, { status: 'completed' });
    expect((await remove(admin, (await itemsOf(done))[0]!.id)).body.error).toBe('order_not_editable');
  });
});

describe('update_order update_qty', () => {
  const reduce = (who: Person, order_item_id: number, quantity: number) => post('update_order', who, { action: 'update_qty', order_item_id, quantity });
  const seed = async () => {
    const id = await addOrder(app, { items: [{ name: 'Fried Rice', priceCents: 18000, quantity: 3 }] });
    return { id, item: (await itemsOf(id))[0]! };
  };

  it('lets the admin reduce a quantity, records the reduction and recomputes the totals', async () => {
    const { id, item } = await seed();
    expect((await reduce(admin, item.id, 1)).body).toEqual({ ok: true });
    expect((await itemsOf(id))[0]!.quantity).toBe(1);
    expect(await order(id)).toMatchObject({ itemsTotalCents: 18000, grandTotalCents: 18000 });
    expect(await app.db.select().from(orderEvents).orderBy(orderEvents.id)).toEqual([
      expect.objectContaining({ kind: 'qty_reduced', itemName: 'Fried Rice', quantity: 2, valueCents: 36000, staffId: admin.id }),
    ]);
  });

  it('is admin only: a cashier gets admin_required, a waitress not_allowed', async () => {
    const { item } = await seed();
    expect((await reduce(cashier, item.id, 1)).body.error).toBe('admin_required');
    expect((await reduce(netsi, item.id, 1)).body.error).toBe('not_allowed');
    expect(await app.db.select().from(orderEvents).orderBy(orderEvents.id)).toHaveLength(0);
  });

  it.each([0, -1, 3, 4, 1.5])('refuses the new quantity %s with invalid_quantity', async (q) => {
    const { item } = await seed();
    expect((await reduce(admin, item.id, q)).body.error).toBe('invalid_quantity');
    expect((await itemsOf(item.orderId))[0]!.quantity).toBe(3);
  });

  it('answers order_not_editable for a closed order', async () => {
    const done = await addOrder(app, { status: 'completed', items: [{ quantity: 2 }] });
    expect((await reduce(admin, (await itemsOf(done))[0]!.id, 1)).body.error).toBe('order_not_editable');
  });
});

describe('delete_order', () => {
  const reject = (who: Person, order_id: number, admin_pin?: string) => post('delete_order', who, admin_pin === undefined ? { order_id } : { order_id, admin_pin });

  it('lets the admin reject any pending order, recording who and what it was worth', async () => {
    const id = await addOrder(app, { createdAt: secondsAgo(90_000), items: [{ priceCents: 18000, quantity: 2 }] });
    expect((await reject(admin, id)).body).toEqual({ ok: true });
    expect(await order(id)).toMatchObject({ status: 'cancelled', cancelledById: admin.id, cancelledAt: T0.toISOString() });
    expect(await app.db.select().from(orderEvents).orderBy(orderEvents.id)).toEqual([
      expect.objectContaining({ orderId: id, kind: 'order_rejected', valueCents: 36000, staffId: admin.id }),
    ]);
  });

  it('lets a cashier reject within the window: 299 seconds is fine, 301 needs an admin PIN', async () => {
    const early = await addOrder(app, { createdAt: secondsAgo(299) });
    expect((await reject(cashier, early)).body.ok).toBe(true);
    expect(await order(early)).toMatchObject({ status: 'cancelled', cancelledById: cashier.id });
    const late = await addOrder(app, { table: '2', createdAt: secondsAgo(301) });
    expect(await reject(cashier, late)).toMatchObject({ status: 400, body: { ok: false, error: 'admin_pin_required' } });
    expect((await order(late)).status).toBe('pending');
  });

  it('accepts any active admin PIN after the window, and ignores a PIN inside it', async () => {
    const late = await addOrder(app, { createdAt: secondsAgo(400) });
    expect((await reject(cashier, late, '1111')).body).toEqual({ ok: true });
    expect((await order(late)).cancelledById).toBe(cashier.id);
    const early = await addOrder(app, { table: '2', createdAt: secondsAgo(10) });
    expect((await reject(cashier, early, '0000')).body.ok).toBe(true);
  });

  it('refuses a wrong PIN, a cashier PIN and the PIN of an inactive admin', async () => {
    await app.addStaff({ name: 'retired', role: 'admin', pin: '9999', active: false });
    const late = await addOrder(app, { createdAt: secondsAgo(400) });
    for (const pin of ['0000', '2222', '9999']) expect(await reject(cashier, late, pin)).toMatchObject({ status: 400, body: { ok: false, error: 'wrong_admin_pin' } });
    expect((await order(late)).status).toBe('pending');
  });

  it('locks the cashier out after five wrong PINs, even for the right one, and releases after 15 minutes', async () => {
    const late = await addOrder(app, { createdAt: secondsAgo(400) });
    for (let i = 0; i < 5; i++) expect((await reject(cashier, late, '0000')).body.error).toBe('wrong_admin_pin');
    const locked = await reject(cashier, late, '1111');
    expect(locked).toMatchObject({ status: 429, body: { ok: false, error: 'too_many_attempts' } });
    expect(locked.headers.get('retry-after')).toBe(String(locked.body.retry_after_seconds));
    expect((await order(late)).status).toBe('pending');

    app.advance(15 * 60 + 1);
    cashier = { id: cashier.id, cookie: cookieFrom((await loginCall('cashier', '2222')).setCookie) }; // the 5-minute idle session has lapsed
    expect((await reject(cashier, await addOrder(app, { table: '3', createdAt: secondsAgo(1000) }), '1111')).body.ok).toBe(true);
  });

  it('forgets earlier wrong PINs once the right one is given', async () => {
    for (let i = 0; i < 4; i++) expect((await reject(cashier, await addOrder(app, { table: `w${i}`, createdAt: secondsAgo(400) }), '0000')).body.error).toBe('wrong_admin_pin');
    expect((await reject(cashier, await addOrder(app, { table: 'ok', createdAt: secondsAgo(400) }), '1111')).body.ok).toBe(true);
    // Four fresh wrong tries are allowed again before the fifth locks.
    for (let i = 0; i < 4; i++) expect((await reject(cashier, await addOrder(app, { table: `x${i}`, createdAt: secondsAgo(400) }), '0000')).body.error).toBe('wrong_admin_pin');
    expect((await reject(cashier, await addOrder(app, { table: 'ok2', createdAt: secondsAgo(400) }), '1111')).body.ok).toBe(true);
  });

  it('counts the lockout per cashier', async () => {
    const other = await addAndLogin(app, 'cashier2', 'cashier', '6666');
    const late = await addOrder(app, { createdAt: secondsAgo(400) });
    for (let i = 0; i < 5; i++) await reject(cashier, late, '0000');
    expect((await reject(other, late, '1111')).body.ok).toBe(true);
  });

  it('a correct PIN does not count against the cashier', async () => {
    for (let i = 0; i < 8; i++) {
      const late = await addOrder(app, { table: `T${i}`, createdAt: secondsAgo(400) });
      expect((await reject(cashier, late, '1111')).body.ok).toBe(true);
    }
  });

  it('is not allowed for a waitress or the kitchen account', async () => {
    const id = await addOrder(app);
    expect((await reject(netsi, id)).body.error).toBe('not_allowed');
    expect((await reject(kitchen, id)).body.error).toBe('not_allowed');
  });

  it('answers order_not_found_or_completed for a closed or unknown order', async () => {
    for (const id of [await addOrder(app, { status: 'completed' }), await addOrder(app, { table: '2', status: 'cancelled' }), 9999]) {
      expect((await reject(admin, id)).body.error).toBe('order_not_found_or_completed');
    }
  });
});

describe('complete_order', () => {
  const complete = (who: Person | null, order_id: number, extra: Record<string, unknown> = {}) =>
    post('complete_order', who, { order_id, payment_methods: ['Cash'], payment_amounts: [0], tip: 0, tip_note: '', tip_waiter: '', ...extra });
  /** A 1,000 Br order. */
  const seed = (table = '5') => addOrder(app, { table, waiterId: netsi.id, waiterName: 'netsi', items: [{ name: 'Rice', priceCents: 50000, quantity: 2 }] });

  it('completes a single-method order with the server total, whatever amount the client sends', async () => {
    const id = await seed();
    app.advance(60);
    expect((await complete(cashier, id, { payment_amounts: [1] })).body).toEqual({ ok: true });
    expect(await order(id)).toMatchObject({
      status: 'completed',
      itemsTotalCents: 100000,
      grandTotalCents: 100000,
      tipCents: 0,
      paymentMethods: 'Cash',
      paymentMethod1: 'Cash',
      paymentAmount1Cents: 100000,
      paymentMethod2: null,
      paymentAmount2Cents: null,
      completedById: cashier.id,
      completedByName: 'cashier',
      completedAt: new Date(T0.getTime() + 60_000).toISOString(),
    });
  });

  it('adds the tip to the total and records who got it', async () => {
    const id = await seed();
    expect((await complete(admin, id, { tip: 20.5, tip_note: '20.5', tip_waiter: ' Netsi ' })).body.ok).toBe(true);
    expect(await order(id)).toMatchObject({ itemsTotalCents: 100000, tipCents: 2050, grandTotalCents: 102050, paymentAmount1Cents: 102050, tipWaiter: 'Netsi', tipNote: '20.5' });
  });

  it('answers tip_waiter_required for a tip with no waiter', async () => {
    const id = await seed();
    expect(await complete(cashier, id, { tip: 10, tip_waiter: '  ' })).toMatchObject({ status: 400, body: { error: 'tip_waiter_required' } });
    expect((await order(id)).status).toBe('pending');
  });

  it('stores a split in the legacy text format, with amount 2 as total minus amount 1', async () => {
    const id = await seed();
    expect((await complete(admin, id, { payment_methods: ['CBE', 'Cash'], payment_amounts: [960, 40] })).body.ok).toBe(true);
    expect(await order(id)).toMatchObject({ paymentMethods: 'CBE: 960 Br + Cash: 40 Br', paymentMethod1: 'CBE', paymentAmount1Cents: 96000, paymentMethod2: 'Cash', paymentAmount2Cents: 4000 });
  });

  it('writes thousands separators like the legacy rows ("CBE: 1,000 Br + Cash: 40 Br")', async () => {
    const id = await addOrder(app, { items: [{ priceCents: 104000, quantity: 1 }] });
    expect((await complete(admin, id, { payment_methods: ['CBE', 'Cash'], payment_amounts: [1000, 40] })).body.ok).toBe(true);
    expect((await order(id)).paymentMethods).toBe('CBE: 1,000 Br + Cash: 40 Br');
  });

  it('keeps amount_1 + amount_2 equal to the grand total when the client is a little off', async () => {
    const id = await seed();
    expect((await complete(admin, id, { payment_methods: ['Telebirr', 'Cash'], payment_amounts: [600, 400.4] })).body.ok).toBe(true);
    expect(await order(id)).toMatchObject({ paymentAmount1Cents: 60000, paymentAmount2Cents: 40000, paymentMethods: 'Telebirr: 600 Br + Cash: 400 Br' });
  });

  it.each([
    [1000.5, true],
    [999.5, true],
    [1000.51, false],
    [999.49, false],
    [1000, true],
  ])('a split summing to %s Br against a 1000 Br total: accepted=%s', async (sum, accepted) => {
    const id = await seed();
    const res = await complete(admin, id, { payment_methods: ['Telebirr', 'Cash'], payment_amounts: [sum - 100, 100] });
    expect(res.body.ok).toBe(accepted);
    if (!accepted) expect(res).toMatchObject({ status: 400, body: { error: 'payment_mismatch' } });
    expect((await order(id)).status).toBe(accepted ? 'completed' : 'pending');
    if (accepted) expect((await order(id)).paymentAmount1Cents! + (await order(id)).paymentAmount2Cents!).toBe(100000);
  });

  it('includes the tip in the split total', async () => {
    const id = await seed();
    expect((await complete(admin, id, { tip: 50, tip_waiter: 'N', payment_methods: ['CBE', 'Cash'], payment_amounts: [1000, 50] })).body.ok).toBe(true);
    expect((await complete(admin, await seed('6'), { tip: 50, tip_waiter: 'N', payment_methods: ['CBE', 'Cash'], payment_amounts: [1000, 0] })).body.error).toBe('payment_mismatch');
  });

  it('refuses unusable payment methods with invalid_payment_method', async () => {
    const id = await seed();
    for (const payment_methods of [[], ['Cash', 'CBE', 'Telebirr'], ['Cash', 'Cash'], ['Bitcoin'], ['cash']]) {
      const res = await complete(admin, id, { payment_methods, payment_amounts: payment_methods.map(() => 100) });
      expect(res.body.error).toBe('invalid_payment_method');
    }
  });

  it('refuses amounts that do not match the methods or are negative with invalid_amount', async () => {
    const id = await seed();
    expect((await complete(admin, id, { payment_methods: ['Cash'], payment_amounts: [] })).body.error).toBe('invalid_amount');
    expect((await complete(admin, id, { payment_methods: ['Cash', 'CBE'], payment_amounts: [1000] })).body.error).toBe('invalid_amount');
    expect((await complete(admin, id, { payment_methods: ['Cash', 'CBE'], payment_amounts: [1100, -100] })).body.error).toBe('invalid_amount');
    expect((await complete(admin, id, { tip: -5 })).body.error).toBe('invalid_amount');
  });

  it('is refused to a waitress with waitress_cannot_complete, and to the kitchen', async () => {
    const id = await seed();
    expect(await complete(netsi, id)).toMatchObject({ status: 400, body: { error: 'waitress_cannot_complete' } });
    expect((await complete(kitchen, id)).body.error).toBe('not_allowed');
    expect((await complete(null, id)).body.error).toBe('not_authenticated');
  });

  it('answers order_not_found_or_completed for a closed or unknown order, and refuses an order with no items', async () => {
    for (const id of [await addOrder(app, { status: 'completed' }), await addOrder(app, { table: '2', status: 'cancelled' }), 9999]) {
      expect((await complete(admin, id)).body.error).toBe('order_not_found_or_completed');
    }
    const empty = await addOrder(app, { table: '3', items: [{}] });
    await app.db.delete(orderItems).where(eq(orderItems.orderId, empty));
    expect((await complete(admin, empty)).body.error).toBe('empty_cart');
  });

  it('does not block completion while kitchen items are still pending', async () => {
    const id = await addOrder(app, { items: [{ kds: 'pending', priceCents: 5000 }] });
    expect((await complete(cashier, id)).body.ok).toBe(true);
  });

  it('cannot be completed twice', async () => {
    const id = await seed();
    expect((await complete(admin, id)).body.ok).toBe(true);
    expect((await complete(admin, id)).body.error).toBe('order_not_found_or_completed');
  });

  describe('receipt rule', () => {
    const bank = (method = 'CBE', amount = 1000) => ({ payment_methods: [method], payment_amounts: [amount] });

    it('a cashier needs the receipt photo of a bank method, an admin does not', async () => {
      const id = await seed();
      expect(await complete(cashier, id, bank())).toMatchObject({ status: 400, body: { error: 'receipt_required' } });
      expect((await order(id)).status).toBe('pending');
      expect((await complete(admin, id, bank())).body.ok).toBe(true);
    });

    it('is satisfied by a receipt for that method on that order', async () => {
      const id = await seed();
      await addReceipt(app, await addOrder(app, { table: 'other' }), cashier.id, 'CBE', 'rc_20261221_080009_eeeeeeeeeeee.jpg'); // another order's receipt does not count
      await addReceipt(app, id, cashier.id, 'Telebirr'); // another method's receipt does not count
      expect((await complete(cashier, id, bank('CBE'))).body.error).toBe('receipt_required');
      await addReceipt(app, id, cashier.id, 'CBE', 'rc_20261221_080001_bbbbbbbbbbbb.jpg');
      expect((await complete(cashier, id, bank('CBE'))).body.ok).toBe(true);
    });

    it('does not apply to Cash', async () => {
      expect((await complete(cashier, await seed())).body.ok).toBe(true);
    });

    it('does not apply to a table in no_receipt_names, but still applies to a lookalike', async () => {
      await setSetting(app, 'no_receipt_names', 'Beu, Lomi');
      expect((await complete(cashier, await seed('LOMI 8824'), bank())).body.ok).toBe(true);
      expect((await complete(cashier, await seed('Beu'), bank('Telebirr'))).body.ok).toBe(true);
      expect((await complete(cashier, await seed('LOMII 8613'), bank())).body.error).toBe('receipt_required');
      expect((await complete(cashier, await seed('KLIK'), bank())).body.error).toBe('receipt_required');
    });

    it('applies to every bank method in a split, and only to those', async () => {
      const id = await seed();
      const split = { payment_methods: ['CBE', 'Telebirr'], payment_amounts: [500, 500] };
      await addReceipt(app, id, cashier.id, 'CBE');
      expect((await complete(cashier, id, split)).body.error).toBe('receipt_required');
      await addReceipt(app, id, cashier.id, 'Telebirr', 'rc_20261221_080002_cccccccccccc.jpg');
      expect((await complete(cashier, id, split)).body.ok).toBe(true);

      const mixed = await seed('7');
      expect((await complete(cashier, mixed, { payment_methods: ['Cash', 'Hiyaw'], payment_amounts: [500, 500] })).body.error).toBe('receipt_required');
      await addReceipt(app, mixed, cashier.id, 'Hiyaw', 'rc_20261221_080003_dddddddddddd.jpg');
      expect((await complete(cashier, mixed, { payment_methods: ['Cash', 'Hiyaw'], payment_amounts: [500, 500] })).body.ok).toBe(true);
    });

    it('does not apply when no configured method needs a receipt', async () => {
      await setSetting(app, 'payment_methods', JSON.stringify([{ name: 'Cash', needs_receipt: false }, { name: 'CBE', needs_receipt: false }]));
      expect((await complete(cashier, await seed(), bank())).body.ok).toBe(true);
    });
  });
});
