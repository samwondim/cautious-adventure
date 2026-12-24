import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orderEvents, orders, staff } from '../../src/db/schema';
import { COMPLETED_PAGE_SIZE, dailyReport } from '../../src/server/domain/reports/daily';
import { addisToday, parseDayRange, previousRange, resolveRange } from '../../src/server/domain/reports/range';
import { CSV_HEADER, exportOrdersCsv } from '../../src/server/domain/csv';
import { createTestApp, type TestApp } from '../helpers/app';
import { addCompletedOrder, addOrder, setSetting } from '../helpers/seed';

let app: TestApp;
let admin: { id: number; role: 'admin' };
beforeEach(async () => {
  app = await createTestApp();
  admin = { id: await app.addStaff({ name: 'Boss', role: 'admin' }), role: 'admin' };
});
afterEach(() => app.cleanup());

const day = (d: string) => parseDayRange(d, d);
// Addis 12:00 on 2026-12-10 is 09:00Z.
const NOON = '2026-12-10T09:00:00.000Z';

describe('ranges', () => {
  it('default to today in Addis time, even when UTC is still on the previous day', () => {
    expect(addisToday(new Date('2026-12-20T21:30:00.000Z'))).toBe('2026-12-21');
    expect(resolveRange({}, new Date('2026-12-20T21:30:00.000Z')).range).toMatchObject({ start: '2026-12-21', end: '2026-12-21', days: 1 });
  });

  it('use one end for both when only one is given', () => {
    expect(resolveRange({ start: '2026-12-01' }, new Date()).range).toMatchObject({ start: '2026-12-01', end: '2026-12-01' });
    expect(resolveRange({ end: '2026-12-05' }, new Date()).range).toMatchObject({ start: '2026-12-05', end: '2026-12-05' });
  });

  it('fall back to today and say why for a bad or too long range', () => {
    const now = new Date('2026-12-21T08:00:00.000Z');
    expect(resolveRange({ start: '2026-12-05', end: '2026-12-01' }, now)).toMatchObject({ error: 'bad_dates', range: { start: '2026-12-21' } });
    expect(resolveRange({ start: 'nonsense', end: '2026-12-01' }, now).error).toBe('bad_dates');
    expect(resolveRange({ start: '2026-02-30', end: '2026-03-01' }, now).error).toBe('bad_dates');
    expect(resolveRange({ start: '2025-01-01', end: '2026-12-01' }, now).error).toBe('range_too_long');
    expect(resolveRange({ start: '2026-01-01', end: '2026-12-31' }, now).range.days).toBe(365);
  });

  it('accept exactly 366 days and refuse 367', () => {
    expect(parseDayRange('2024-01-01', '2024-12-31').days).toBe(366);
    expect(() => parseDayRange('2024-01-01', '2025-01-01')).toThrow(expect.objectContaining({ code: 'range_too_long' }));
  });

  it('cover an Addis day as 21:00Z to 21:00Z and the previous range ends the day before', () => {
    expect(day('2026-12-10')).toMatchObject({ from: '2026-12-09T21:00:00.000Z', until: '2026-12-10T21:00:00.000Z' });
    expect(previousRange(parseDayRange('2026-12-08', '2026-12-10'))).toMatchObject({ start: '2026-12-05', end: '2026-12-07', days: 3 });
    expect(previousRange(day('2026-03-01'))).toMatchObject({ start: '2026-02-28', end: '2026-02-28' });
  });
});

describe('totals', () => {
  it('count completed orders by the Addis day of completion, with the midnight edges', async () => {
    await addCompletedOrder(app, { completedAt: '2026-12-09T20:59:59.999Z', pay: [['Cash', 10000]] }); // 23:59:59 on the 9th
    await addCompletedOrder(app, { completedAt: '2026-12-09T21:00:00.000Z', pay: [['Cash', 20000]] }); // 00:00 on the 10th
    await addCompletedOrder(app, { completedAt: '2026-12-10T20:59:59.999Z', pay: [['Cash', 30000]] }); // 23:59 on the 10th
    await addCompletedOrder(app, { completedAt: '2026-12-10T21:00:00.000Z', pay: [['Cash', 40000]] }); // 00:00 on the 11th
    const r = await dailyReport(app, admin, day('2026-12-10'));
    expect(r.totals).toMatchObject({ orders: 2, grandTotalCents: 50000, itemsTotalCents: 50000, tipCents: 0 });
    expect((await dailyReport(app, admin, day('2026-12-09'))).totals.grandTotalCents).toBe(10000);
    expect((await dailyReport(app, admin, day('2026-12-11'))).totals.grandTotalCents).toBe(40000);
  });

  it('add tips to the grand total but not to the items total, and sum items sold', async () => {
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 12000]], tipCents: 2000, tipTo: 'Abel', items: [{ name: 'Burger', priceCents: 5000, quantity: 2 }] });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['CBE', 3000]], items: [{ name: 'Tea', priceCents: 1000, quantity: 3 }] });
    const r = await dailyReport(app, admin, day('2026-12-10'));
    expect(r.totals).toEqual({ orders: 2, itemsSold: 5, itemsTotalCents: 13000, tipCents: 2000, grandTotalCents: 15000 });
  });

  it('are zero for an empty range', async () => {
    const r = await dailyReport(app, admin, day('2026-12-10'));
    expect(r.totals).toEqual({ orders: 0, itemsSold: 0, itemsTotalCents: 0, tipCents: 0, grandTotalCents: 0 });
    expect(r.byMethod).toEqual([]);
    expect(r.completed).toMatchObject({ matchCount: 0, first: 0, last: 0, rows: [], page: 1, pageCount: 1 });
  });

  it('leave out pending and cancelled orders', async () => {
    await addOrder(app, { status: 'pending' });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 1000]] });
    const cancelled = await addOrder(app, { status: 'completed', completedAt: NOON });
    await app.db.update(orders).set({ status: 'cancelled' }).where(eq(orders.id, cancelled));
    expect((await dailyReport(app, admin, day('2026-12-10'))).totals.orders).toBe(1);
  });

  it('compare with the previous period of the same length', async () => {
    await addCompletedOrder(app, { completedAt: '2026-12-09T09:00:00.000Z', pay: [['Cash', 10000]] });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 15000]] });
    const r = await dailyReport(app, admin, day('2026-12-10'));
    expect(r.previous.range.start).toBe('2026-12-09');
    expect(r.previous.totals.grandTotalCents).toBe(10000);
  });
});

describe('payments', () => {
  it('count each method of a split payment with its own amount', async () => {
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 5000], ['CBE', 46000]], tipCents: 2000 });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 7000]] });
    const r = await dailyReport(app, admin, day('2026-12-10'));
    expect(r.byMethod).toEqual([
      { method: 'CBE', cents: 46000, orders: 1 },
      { method: 'Cash', cents: 12000, orders: 2 },
    ]);
    expect(r.byMethod.reduce((a, m) => a + m.cents, 0)).toBe(r.totals.grandTotalCents);
  });

  it('filter the completed orders by method: the count and the amount paid with it, not the order totals', async () => {
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 5000], ['CBE', 46000]] });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['CBE', 1000]] });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Telebirr', 2000]] });
    const cbe = await dailyReport(app, admin, day('2026-12-10'), { method: 'CBE' });
    expect(cbe.completed).toMatchObject({ method: 'CBE', matchCount: 2, matchCents: 47000 });
    expect(cbe.completed.rows).toHaveLength(2);
    const cash = await dailyReport(app, admin, day('2026-12-10'), { method: 'Cash' });
    expect(cash.completed).toMatchObject({ matchCount: 1, matchCents: 5000 });
    expect(cash.completed.rows[0]!.pay).toEqual({ Cash: 5000, CBE: 46000 });
    expect((await dailyReport(app, admin, day('2026-12-10'), { method: 'Hiyaw' })).completed).toMatchObject({ matchCount: 0, matchCents: 0, rows: [] });
  });

  it('offer the configured methods first, then any other method seen', async () => {
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Old Bank', 1000]] });
    const r = await dailyReport(app, admin, day('2026-12-10'));
    expect(r.methods).toEqual(['Cash', 'Telebirr', 'CBE', 'Hiyaw', 'Old Bank']);
    await setSetting(app, 'payment_methods', JSON.stringify([{ name: 'Cash', needs_receipt: false }]));
    expect((await dailyReport(app, admin, day('2026-12-10'))).methods).toEqual(['Cash', 'Old Bank']);
  });

  it('total the tips by the person who got them, with a name for tips nobody named', async () => {
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 11000]], tipCents: 1000, tipTo: 'Abel' });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 12000]], tipCents: 2000, tipTo: 'Abel' });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 10500]], tipCents: 500, tipTo: null });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 9000]] });
    expect((await dailyReport(app, admin, day('2026-12-10'))).tipsByStaff).toEqual([
      { name: 'Abel', cents: 3000, orders: 2 },
      { name: '(no name)', cents: 500, orders: 1 },
    ]);
  });
});

describe('items served and the order list', () => {
  it('group items by name with quantity and revenue, most sold first, keeping items that left the menu', async () => {
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 17000]], items: [{ name: 'Burger', priceCents: 5000, quantity: 3 }, { name: 'Old Special', priceCents: 2000, quantity: 1 }] });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 5000]], items: [{ name: 'Burger', priceCents: 5000, quantity: 1 }] });
    expect((await dailyReport(app, admin, day('2026-12-10'))).itemsServed).toEqual([
      { name: 'Burger', quantity: 4, revenueCents: 20000 },
      { name: 'Old Special', quantity: 1, revenueCents: 2000 },
    ]);
  });

  it('list the newest order first with its items, staff and payment', async () => {
    const staffId = await app.addStaff({ name: 'Netsi', role: 'cashier' });
    await app.db.update(staff).set({ color: '#3498db' }).where(eq(staff.id, staffId));
    await addCompletedOrder(app, { table: '7', completedAt: '2026-12-10T08:00:00.000Z', pay: [['Cash', 5000]], waiterName: 'Sara', staffId, staffName: 'Netsi', items: [{ name: 'Burger', priceCents: 5000, quantity: 1 }] });
    await addCompletedOrder(app, { table: '9', completedAt: '2026-12-10T10:00:00.000Z', pay: [['CBE', 3000]] });
    const rows = (await dailyReport(app, admin, day('2026-12-10'))).completed.rows;
    expect(rows.map((r) => r.table)).toEqual(['9', '7']);
    expect(rows[1]).toMatchObject({ waiter: 'Sara', staff: 'Netsi', staffColor: '#3498db', items: ['1x Burger'], totalCents: 5000 });
  });

  it('page through a long list while the totals cover the whole range', async () => {
    for (let i = 0; i < COMPLETED_PAGE_SIZE + 5; i++) await addCompletedOrder(app, { completedAt: `2026-12-10T09:${String(i % 60).padStart(2, '0')}:00.000Z`, pay: [['Cash', 100]] });
    const first = await dailyReport(app, admin, day('2026-12-10'));
    expect(first.completed).toMatchObject({ page: 1, pageCount: 2, first: 1, last: COMPLETED_PAGE_SIZE, matchCount: COMPLETED_PAGE_SIZE + 5 });
    expect(first.completed.rows).toHaveLength(COMPLETED_PAGE_SIZE);
    const second = await dailyReport(app, admin, day('2026-12-10'), { page: 2 });
    expect(second.completed).toMatchObject({ page: 2, first: COMPLETED_PAGE_SIZE + 1, last: COMPLETED_PAGE_SIZE + 5 });
    expect(second.completed.rows).toHaveLength(5);
    expect(second.totals.orders).toBe(COMPLETED_PAGE_SIZE + 5);
    expect((await dailyReport(app, admin, day('2026-12-10'), { page: 99 })).completed.page).toBe(2);
    expect((await dailyReport(app, admin, day('2026-12-10'), { page: -3 })).completed.page).toBe(1);
  });
});

describe('rejected, cancelled and removed', () => {
  it('place a cancelled order on the day of cancelled_at, or of created_at when there is none', async () => {
    const a = await addOrder(app, { status: 'cancelled', createdAt: '2026-12-09T09:00:00.000Z', items: [{ name: 'Burger', priceCents: 5000, quantity: 2 }] });
    await app.db.update(orders).set({ cancelledAt: '2026-12-10T09:00:00.000Z' }).where(eq(orders.id, a));
    await addOrder(app, { status: 'cancelled', createdAt: '2026-12-10T10:00:00.000Z', items: [{ name: 'Tea', priceCents: 1000, quantity: 1 }] }); // imported: no cancelled_at
    const r = await dailyReport(app, admin, day('2026-12-10'));
    expect(r.cancelled.count).toBe(2);
    expect(r.cancelled.valueCents).toBe(11000);
    expect(r.cancelled.rows.map((x) => x.items)).toEqual([['1x Tea'], ['2x Burger']]);
    expect((await dailyReport(app, admin, day('2026-12-09'))).cancelled.count).toBe(0);
    expect(r.totals.orders).toBe(0);
  });

  it('list removed items and reduced quantities of the range with who did it', async () => {
    const order = await addOrder(app, { table: '12' });
    await app.db.insert(orderEvents).values({ orderId: order, kind: 'item_removed', itemName: 'Burger', quantity: 1, valueCents: 5000, reason: null, staffId: admin.id, at: '2026-12-10T09:00:00.000Z' });
    await app.db.insert(orderEvents).values({ orderId: order, kind: 'qty_reduced', itemName: 'Tea', quantity: 2, valueCents: 2000, staffId: admin.id, at: '2026-12-10T10:00:00.000Z' });
    await app.db.insert(orderEvents).values({ orderId: order, kind: 'order_rejected', valueCents: 9999, staffId: admin.id, at: '2026-12-10T10:00:00.000Z' });
    await app.db.insert(orderEvents).values({ orderId: order, kind: 'item_removed', itemName: 'Later', quantity: 1, valueCents: 100, at: '2026-12-11T10:00:00.000Z' });
    const r = await dailyReport(app, admin, day('2026-12-10'));
    expect(r.removed).toMatchObject({ count: 2, valueCents: 7000 });
    expect(r.removed.rows.map((x) => [x.item, x.table, x.staff])).toEqual([['Tea', '12', 'Boss'], ['Burger', '12', 'Boss']]);
  });
});

describe('access', () => {
  it('is for admin and cashier only', async () => {
    for (const role of ['waitress', 'kitchen'] as const) {
      await expect(dailyReport(app, { id: 99, role }, day('2026-12-10'))).rejects.toThrow(expect.objectContaining({ code: 'not_allowed' }));
    }
    await expect(dailyReport(app, { id: 99, role: 'cashier' }, day('2026-12-10'))).resolves.not.toThrow();
  });
});

describe('the report and the CSV export agree', () => {
  it('give the same count and totals for a range', async () => {
    await addCompletedOrder(app, { completedAt: '2026-12-09T20:59:00.000Z', pay: [['Cash', 1000]] });
    await addCompletedOrder(app, { completedAt: NOON, pay: [['Cash', 5000], ['CBE', 46000]], tipCents: 2000 });
    await addCompletedOrder(app, { completedAt: '2026-12-10T21:00:00.000Z', pay: [['Telebirr', 700]] });
    const range = parseDayRange('2026-12-10', '2026-12-10');
    const report = await dailyReport(app, admin, range);
    const lines = (await exportOrdersCsv(app, '2026-12-10', '2026-12-10')).body.trim().split('\r\n');
    expect(lines.length - 1).toBe(report.totals.orders);
    expect(report.totals.grandTotalCents).toBe(51000);
    // Seeded text holds no commas, so a plain split is enough here (the real-data test parses quotes).
    const total = lines.slice(1).reduce((sum, line) => sum + Math.round(Number(line.split(',')[CSV_HEADER.indexOf('Total')]) * 100), 0);
    expect(total).toBe(report.totals.grandTotalCents);
  });
});
