/**
 * The daily report (PORT_PLAN.md 18.1 and 18.4). The legacy page was drawn by PHP we do not have, so the meaning of
 * each figure is rebuilt from the data and checked against the per-day totals of the snapshot (see the fixture test).
 *
 *  - A completed order belongs to the Addis day of `completed_at`. Totals are sums over completed orders; the grand
 *    total is items plus tip.
 *  - A split payment counts each method's own amount, so the by-method figures add up to the grand total.
 *  - A rejected or cancelled order belongs to the day of `cancelled_at`; imported orders have no such time, so
 *    their `created_at` is used.
 *  - Removed items are the `item_removed` and `qty_reduced` events of the range, by the day of the event.
 */
import { and, asc, desc, eq, gt, gte, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { orderEvents, orderItems, orders, staff, type StaffRole } from '../../../db/schema';
import { readTransaction } from '../../../db/client';
import type { AppContext } from '../../context';
import type { Executor } from '../tx';
import { DomainError } from '../errors';
import { paymentMethods } from '../settings';
import { previousRange, type DayRange } from './range';

export const DAILY_ROLES: readonly StaffRole[] = ['admin', 'cashier'];
/** Completed orders shown per page; the totals always cover the whole range. */
export const COMPLETED_PAGE_SIZE = 100;
/** The rejected and removed lists stop here; the count in the card is always complete. */
export const LIST_LIMIT = 500;

export interface Totals {
  orders: number;
  itemsSold: number;
  itemsTotalCents: number;
  tipCents: number;
  grandTotalCents: number;
}

export interface CompletedRow {
  id: number;
  completedAt: string;
  table: string;
  items: string[];
  payment: string | null;
  tipCents: number;
  tipTo: string | null;
  waiter: string | null;
  staff: string | null;
  staffColor: string | null;
  totalCents: number;
  /** Each method's own amount (a split order has two). */
  pay: Record<string, number>;
}

export interface DailyReport {
  range: DayRange;
  totals: Totals;
  previous: { range: DayRange; totals: Totals };
  byMethod: { method: string; cents: number; orders: number }[];
  tipsByStaff: { name: string; cents: number; orders: number }[];
  itemsServed: { name: string; quantity: number; revenueCents: number }[];
  /** The payment methods the filter offers: the configured ones, then any other seen in the range. */
  methods: string[];
  completed: {
    /** The method filter, or '' for all. */
    method: string;
    /** Orders paid (at least partly) with the method, and the amount paid with it; the whole range when no filter. */
    matchCount: number;
    matchCents: number;
    page: number;
    pageCount: number;
    first: number;
    last: number;
    rows: CompletedRow[];
  };
  /** The order the page was opened for, and the list that holds its row; `list` is null when neither does. */
  focus: { orderId: number; list: 'completed' | 'cancelled' | null } | null;
  cancelled: { count: number; valueCents: number; rows: { id: number; placedAt: string; table: string; items: string[]; valueCents: number }[] };
  removed: { count: number; valueCents: number; rows: { id: number; at: string; table: string | null; item: string | null; quantity: number | null; valueCents: number; reason: string | null; staff: string | null }[] };
}

interface Viewer {
  id: number;
  role: StaffRole;
}

async function totalsFor(db: Executor, range: DayRange): Promise<Totals> {
  const [sums] = await db.execute<{ orders: number; items_total: number; tips: number; grand: number }>(sql`
    SELECT count(*) AS orders, coalesce(sum(items_total_cents), 0) AS items_total, coalesce(sum(tip_cents), 0) AS tips, coalesce(sum(grand_total_cents), 0) AS grand
      FROM orders WHERE status = 'completed' AND completed_at >= ${range.from} AND completed_at < ${range.until}`);
  const [sold] = await db.execute<{ n: number }>(sql`
    SELECT coalesce(sum(i.quantity), 0) AS n FROM order_items i JOIN orders o ON o.id = i.order_id
     WHERE o.status = 'completed' AND o.completed_at >= ${range.from} AND o.completed_at < ${range.until}`);
  return { orders: sums!.orders, itemsSold: sold!.n, itemsTotalCents: sums!.items_total, tipCents: sums!.tips, grandTotalCents: sums!.grand };
}

const itemText = (i: { quantity: number; itemName: string }) => `${i.quantity}x ${i.itemName}`;

async function itemsByOrder(db: Executor, ids: number[]): Promise<Map<number, string[]>> {
  const map = new Map<number, string[]>();
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db.select().from(orderItems).where(inArray(orderItems.orderId, ids.slice(i, i + 500))).orderBy(asc(orderItems.id));
    for (const row of rows) map.set(row.orderId, [...(map.get(row.orderId) ?? []), itemText(row)]);
  }
  return map;
}

export async function dailyReport(app: AppContext, viewer: Viewer, range: DayRange, opts: DailyOptions = {}): Promise<DailyReport> {
  if (!DAILY_ROLES.includes(viewer.role)) throw new DomainError('not_allowed');
  return readTransaction(app.db, (db) => buildDailyReport(db, range, opts));
}

export interface DailyOptions {
  method?: string;
  page?: number;
  /** Open the completed orders on the page that holds this one. */
  orderId?: number | null;
}

/** The page of the completed orders (newest first) that holds the order, or null when the list does not have it. */
async function pageOf(db: Executor, match: SQL | undefined, orderId: number): Promise<number | null> {
  const found = (await db.select({ at: orders.completedAt }).from(orders).where(and(match, eq(orders.id, orderId))))[0];
  if (!found?.at) return null;
  const before = or(gt(orders.completedAt, found.at), and(eq(orders.completedAt, found.at), gt(orders.id, orderId)));
  const ahead = (await db.select({ n: sql<number>`count(*)` }).from(orders).where(and(match, before)))[0]?.n ?? 0;
  return Math.floor(ahead / COMPLETED_PAGE_SIZE) + 1;
}

async function buildDailyReport(db: Executor, range: DayRange, opts: DailyOptions): Promise<DailyReport> {
  const inRange = sql`status = 'completed' AND completed_at >= ${range.from} AND completed_at < ${range.until}`;

  const totals = await totalsFor(db, range);
  const prevRange = previousRange(range);

  // Each method's own amount: a split order contributes to both of its methods.
  const byMethod = (
    await db.execute<{ method: string; cents: number | null; orders: number }>(sql`
      SELECT method, sum(cents) AS cents, count(*) AS orders FROM (
        SELECT payment_method_1 AS method, payment_amount_1_cents AS cents FROM orders WHERE ${inRange} AND payment_method_1 IS NOT NULL
        UNION ALL
        SELECT payment_method_2, payment_amount_2_cents FROM orders WHERE ${inRange} AND payment_method_2 IS NOT NULL
      ) AS paid GROUP BY method ORDER BY cents DESC NULLS LAST, method`)
  ).map((r) => ({ method: r.method, cents: r.cents ?? 0, orders: r.orders }));

  const tipsByStaff = [
    ...(await db.execute<{ name: string; cents: number; orders: number }>(sql`
      SELECT coalesce(nullif(trim(tip_waiter), ''), '(no name)') AS name, sum(tip_cents) AS cents, count(*) AS orders
        FROM orders WHERE ${inRange} AND tip_cents > 0 GROUP BY 1 ORDER BY cents DESC, name`)),
  ];

  const itemsServed = (
    await db.execute<{ name: string; quantity: number; revenue: number }>(sql`
      SELECT i.item_name AS name, sum(i.quantity) AS quantity, sum(i.price_cents * i.quantity) AS revenue
        FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.status = 'completed' AND o.completed_at >= ${range.from} AND o.completed_at < ${range.until}
       GROUP BY i.item_name ORDER BY quantity DESC, name`)
  ).map((r) => ({ name: r.name, quantity: r.quantity, revenueCents: r.revenue }));

  // The method filter. An unknown method simply matches nothing.
  const method = opts.method ?? '';
  const configured = (await paymentMethods(db)).map((m) => m.name);
  const methods = [...configured, ...byMethod.map((m) => m.method).filter((m) => !configured.includes(m))];
  const match = and(
    eq(orders.status, 'completed'),
    gte(orders.completedAt, range.from),
    lt(orders.completedAt, range.until),
    method ? or(eq(orders.paymentMethod1, method), eq(orders.paymentMethod2, method)) : undefined,
  );
  const matchCount = (await db.select({ n: sql<number>`count(*)` }).from(orders).where(match))[0]?.n ?? 0;
  const matchCents = method
    ? (byMethod.find((m) => m.method === method)?.cents ?? 0)
    : totals.grandTotalCents;

  const pageCount = Math.max(1, Math.ceil(matchCount / COMPLETED_PAGE_SIZE));
  const orderId = opts.orderId ?? null;
  const orderPage = orderId === null ? null : await pageOf(db, match, orderId);
  const page = orderPage ?? Math.min(Math.max(1, Math.trunc(opts.page ?? 1) || 1), pageCount);
  const rows = await db
    .select({ o: orders, color: staff.color })
    .from(orders)
    .leftJoin(staff, eq(staff.id, orders.completedById))
    .where(match)
    .orderBy(desc(orders.completedAt), desc(orders.id))
    .limit(COMPLETED_PAGE_SIZE)
    .offset((page - 1) * COMPLETED_PAGE_SIZE);
  const items = await itemsByOrder(db, rows.map((r) => r.o.id));

  const completedRows: CompletedRow[] = rows.map(({ o, color }) => {
    const pay: Record<string, number> = {};
    if (o.paymentMethod1 !== null && o.paymentAmount1Cents !== null) pay[o.paymentMethod1] = (pay[o.paymentMethod1] ?? 0) + o.paymentAmount1Cents;
    if (o.paymentMethod2 !== null && o.paymentAmount2Cents !== null) pay[o.paymentMethod2] = (pay[o.paymentMethod2] ?? 0) + o.paymentAmount2Cents;
    return {
      id: o.id,
      completedAt: o.completedAt ?? '',
      table: o.tableNo,
      items: items.get(o.id) ?? [],
      payment: o.paymentMethods,
      tipCents: o.tipCents,
      tipTo: o.tipWaiter,
      waiter: o.waiterName,
      staff: o.completedByName,
      staffColor: color,
      totalCents: o.grandTotalCents,
      pay,
    };
  });

  // Rejected and cancelled orders: the day of `cancelled_at`, or of `created_at` for imported ones that have none.
  const cancelledWhere = sql`${orders.status} = 'cancelled' AND coalesce(${orders.cancelledAt}, ${orders.createdAt}) >= ${range.from} AND coalesce(${orders.cancelledAt}, ${orders.createdAt}) < ${range.until}`;
  const cancelledSum = (await db
    .select({ n: sql<number>`count(*)`, v: sql<number>`coalesce(sum(${orders.itemsTotalCents}), 0)` })
    .from(orders)
    .where(cancelledWhere))[0]!;
  const cancelledRows = await db.select().from(orders).where(cancelledWhere).orderBy(desc(orders.createdAt), desc(orders.id)).limit(LIST_LIMIT);
  const cancelledItems = await itemsByOrder(db, cancelledRows.map((o) => o.id));

  const removedWhere = and(inArray(orderEvents.kind, ['item_removed', 'qty_reduced']), gte(orderEvents.at, range.from), lt(orderEvents.at, range.until));
  const removedSum = (await db
    .select({ n: sql<number>`count(*)`, v: sql<number>`coalesce(sum(${orderEvents.valueCents}), 0)` })
    .from(orderEvents)
    .where(removedWhere))[0]!;
  const removedRows = await db
    .select({ e: orderEvents, table: orders.tableNo, staffName: staff.name })
    .from(orderEvents)
    .leftJoin(orders, eq(orders.id, orderEvents.orderId))
    .leftJoin(staff, eq(staff.id, orderEvents.staffId))
    .where(removedWhere)
    .orderBy(desc(orderEvents.at), desc(orderEvents.id))
    .limit(LIST_LIMIT);

  const focusList = orderPage !== null ? 'completed' : cancelledRows.some((o) => o.id === orderId) ? 'cancelled' : null;

  return {
    range,
    focus: orderId === null ? null : { orderId, list: focusList },
    totals,
    previous: { range: prevRange, totals: await totalsFor(db, prevRange) },
    byMethod,
    tipsByStaff,
    itemsServed,
    methods,
    completed: {
      method,
      matchCount,
      matchCents,
      page,
      pageCount,
      first: matchCount === 0 ? 0 : (page - 1) * COMPLETED_PAGE_SIZE + 1,
      last: (page - 1) * COMPLETED_PAGE_SIZE + completedRows.length,
      rows: completedRows,
    },
    cancelled: {
      count: cancelledSum.n,
      valueCents: cancelledSum.v,
      rows: cancelledRows.map((o) => ({ id: o.id, placedAt: o.createdAt, table: o.tableNo, items: cancelledItems.get(o.id) ?? [], valueCents: o.itemsTotalCents })),
    },
    removed: {
      count: removedSum.n,
      valueCents: removedSum.v,
      rows: removedRows.map(({ e, table, staffName }) => ({
        id: e.id,
        at: e.at,
        table,
        item: e.itemName,
        quantity: e.quantity,
        valueCents: e.valueCents,
        reason: e.reason,
        staff: staffName,
      })),
    },
  };
}
