import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orderItems, orders } from '../../src/db/schema';
import { SENT_PAGE_SIZE, kitchenReport } from '../../src/server/domain/reports/kitchen';
import { parseDayRange } from '../../src/server/domain/reports/range';
import { createTestApp, type TestApp } from '../helpers/app';
import { addKdsLog, addMenuItem, addOrder } from '../helpers/seed';

let app: TestApp;
const admin = { id: 1, role: 'admin' as const };
beforeEach(async () => {
  app = await createTestApp();
  for (const [id, name] of [[7, 'Burger'], [8, 'Fries'], [9, 'Cola'], [12, 'Pizza']] as const) await addMenuItem(app, { id, name, category: 'Food' });
});
afterEach(() => app.cleanup());

const day = parseDayRange('2026-12-10', '2026-12-10');
const AT = (hhmm: string) => `2026-12-10T${hhmm}:00.000Z`; // 06:00Z is 09:00 in Addis

/** A completed order whose items were sent to the kitchen. */
function soldOrder(items: { name: string; menuItemId: number; quantity: number; kds?: 'ready' | 'pending' | 'none' }[], completedAt = AT('10:00')) {
  return addOrder(app, { status: 'completed', completedAt, items: items.map((i) => ({ name: i.name, menuItemId: i.menuItemId, quantity: i.quantity, kds: i.kds ?? 'ready' })) });
}

describe('cards and the cooked table', () => {
  it('count what the kitchen marked ready in the range, with average and slowest cook time', async () => {
    await addKdsLog(app, { orderId: 1, menuItemId: 7, name: 'Burger', quantity: 2, readyAt: AT('06:00'), prepSeconds: 120 });
    await addKdsLog(app, { orderId: 2, menuItemId: 7, name: 'Burger', quantity: 1, readyAt: AT('07:00'), prepSeconds: 300 });
    await addKdsLog(app, { orderId: 2, menuItemId: 8, name: 'Fries', quantity: 4, readyAt: AT('07:00'), prepSeconds: null });
    const r = await kitchenReport(app, admin, day);
    expect(r.cards).toMatchObject({ itemsCooked: 7, dishes: 2, ordersServed: 2, avgSeconds: 210 });
    expect(r.cooked).toEqual([
      { menuItemId: 8, name: 'Fries', quantity: 4, avgSeconds: null, slowestSeconds: null },
      { menuItemId: 7, name: 'Burger', quantity: 3, avgSeconds: 210, slowestSeconds: 300 },
    ]);
  });

  it('use Addis days for ready_at: 21:00Z belongs to the next day', async () => {
    await addKdsLog(app, { orderId: 1, menuItemId: 7, name: 'Burger', readyAt: '2026-12-09T20:59:59.999Z' });
    await addKdsLog(app, { orderId: 2, menuItemId: 7, name: 'Burger', readyAt: '2026-12-09T21:00:00.000Z' });
    await addKdsLog(app, { orderId: 3, menuItemId: 7, name: 'Burger', readyAt: '2026-12-10T21:00:00.000Z' });
    expect((await kitchenReport(app, admin, day)).cards.itemsCooked).toBe(1);
  });

  it('are empty and zero for an empty range', async () => {
    const r = await kitchenReport(app, admin, day);
    expect(r.cards).toEqual({ itemsCooked: 0, dishes: 0, ordersServed: 0, avgSeconds: null, sold: 0, difference: 0 });
    expect(r.sent).toMatchObject({ total: 0, first: 0, last: 0, orders: [], pageCount: 1 });
  });
});

describe('kitchen vs sales', () => {
  it('compare cooked with sold per dish, counting only kitchen lines of completed orders', async () => {
    await addKdsLog(app, { orderId: 1, menuItemId: 7, name: 'Burger', quantity: 3, readyAt: AT('06:00') });
    await addKdsLog(app, { orderId: 2, menuItemId: 8, name: 'Fries', quantity: 2, readyAt: AT('06:00') });
    await soldOrder([{ name: 'Burger', menuItemId: 7, quantity: 2 }, { name: 'Cola', menuItemId: 9, quantity: 5, kds: 'none' }, { name: 'Fries', menuItemId: 8, quantity: 2, kds: 'pending' }]);
    const cancelled = await soldOrder([{ name: 'Burger', menuItemId: 7, quantity: 10 }]);
    await app.db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, cancelled));
    const r = await kitchenReport(app, admin, day);
    expect(r.cards).toMatchObject({ itemsCooked: 5, sold: 4, difference: 1 });
    expect(r.compare.rows).toEqual([
      { menuItemId: 7, name: 'Burger', cooked: 3, sold: 2, difference: 1 },
      { menuItemId: 8, name: 'Fries', cooked: 2, sold: 2, difference: 0 },
    ]);
    expect(r.compare.differences).toBe(1);
  });

  it('shows a dish that was sold but never cooked, and narrows to the differences on request', async () => {
    await addKdsLog(app, { orderId: 1, menuItemId: 8, name: 'Fries', quantity: 2, readyAt: AT('06:00') });
    await soldOrder([{ name: 'Fries', menuItemId: 8, quantity: 2 }, { name: 'Pizza', menuItemId: 12, quantity: 3 }]);
    expect((await kitchenReport(app, admin, day)).compare.rows.map((r) => r.name)).toEqual(['Pizza', 'Fries']);
    const only = await kitchenReport(app, admin, day, { onlyDifferences: true });
    expect(only.compare).toMatchObject({ onlyDifferences: true, differences: 1 });
    expect(only.compare.rows).toEqual([{ menuItemId: 12, name: 'Pizza', cooked: 0, sold: 3, difference: -3 }]);
  });
});

describe('flags: nothing is hidden', () => {
  it('counts and flags lines of deleted orders, deleted items and cancelled orders', async () => {
    const live = await addOrder(app, { status: 'completed', completedAt: AT('10:00'), items: [{ name: 'Burger', menuItemId: 7, kds: 'ready' }] });
    const liveItem = (await app.db.select().from(orderItems).where(eq(orderItems.orderId, live)).orderBy(orderItems.id))[0]!.id;
    const gone = await addOrder(app, { status: 'cancelled', items: [{ name: 'Fries', menuItemId: 8, kds: 'ready' }] });
    const goneItem = (await app.db.select().from(orderItems).where(eq(orderItems.orderId, gone)).orderBy(orderItems.id))[0]!.id;
    await addKdsLog(app, { orderId: live, orderItemId: liveItem, menuItemId: 7, name: 'Burger', readyAt: AT('06:00') });
    await addKdsLog(app, { orderId: 9999, orderItemId: 9999, menuItemId: 7, name: 'Burger', readyAt: AT('06:10') }); // order and item deleted
    await addKdsLog(app, { orderId: live, orderItemId: 8888, menuItemId: 7, name: 'Burger', readyAt: AT('06:20') }); // item deleted only
    await addKdsLog(app, { orderId: gone, orderItemId: goneItem, menuItemId: 8, name: 'Fries', readyAt: AT('06:30') });
    const r = await kitchenReport(app, admin, day);
    expect(r.flagged).toEqual({ deletedOrder: 1, deletedItem: 2, cancelledOrder: 1 });
    expect(r.cards.itemsCooked).toBe(4); // flagged lines still count
    const flags = new Map(r.sent.orders.flatMap((o) => o.lines.map((l) => [l.id, l.flags] as const)));
    expect([...flags.values()].sort()).toEqual([[], ['cancelled_order'], ['deleted_item'], ['deleted_order', 'deleted_item']].sort());
  });
});

describe('every dish sent out', () => {
  it('groups lines by order, newest first, with the slowest line and who marked them', async () => {
    await addKdsLog(app, { orderId: 1, menuItemId: 7, name: 'Burger', quantity: 2, table: 'A1', readyAt: AT('06:00'), prepSeconds: 100, readyBy: 'Abel' });
    await addKdsLog(app, { orderId: 1, menuItemId: 8, name: 'Fries', table: 'A1', readyAt: AT('06:05'), prepSeconds: 400, readyBy: 'Hana' });
    await addKdsLog(app, { orderId: 2, menuItemId: 7, name: 'Burger', table: 'B2', readyAt: AT('08:00'), prepSeconds: 60 });
    const r = await kitchenReport(app, admin, day);
    expect(r.sent.orders.map((o) => o.table)).toEqual(['B2', 'A1']);
    const a1 = r.sent.orders[1]!;
    expect(a1).toMatchObject({ quantity: 3, avgSeconds: 250, slowestSeconds: 400, slowestName: 'Fries', markedBy: ['Abel', 'Hana'] });
    expect(a1.lines.map((l) => l.name)).toEqual(['Burger', 'Fries']);
  });

  it('pages through the orders', async () => {
    for (let i = 1; i <= SENT_PAGE_SIZE + 3; i++) await addKdsLog(app, { orderId: i, menuItemId: 7, name: 'Burger', readyAt: `2026-12-10T08:${String(i % 60).padStart(2, '0')}:00.000Z` });
    expect((await kitchenReport(app, admin, day)).sent).toMatchObject({ page: 1, pageCount: 2, first: 1, last: SENT_PAGE_SIZE, total: SENT_PAGE_SIZE + 3 });
    const second = (await kitchenReport(app, admin, day, { page: 2 })).sent;
    expect(second).toMatchObject({ page: 2, first: SENT_PAGE_SIZE + 1, last: SENT_PAGE_SIZE + 3 });
    expect(second.orders).toHaveLength(3);
  });
});

describe('access', () => {
  it('is for the admin only', async () => {
    for (const role of ['cashier', 'waitress', 'kitchen'] as const) await expect(kitchenReport(app, { id: 2, role }, day)).rejects.toThrow(expect.objectContaining({ code: 'not_allowed' }));
  });
});
