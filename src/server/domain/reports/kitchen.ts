/**
 * The kitchen report (PORT_PLAN.md 18.1 and 18.4).
 *
 *  - A dish belongs to the Addis day of `kds_log.ready_at`.
 *  - Cook time is `prep_seconds`; rows without one are ignored in the averages.
 *  - Kitchen vs sales: per menu item, the quantity the kitchen marked ready against the quantity sold on completed
 *    orders in the same range, counting only order lines that were sent to the kitchen (`kds_status` is not `none`).
 *  - The imported history has kitchen rows for orders and items that no longer exist. They are counted and shown,
 *    flagged ("Deleted order", "Deleted item"), never hidden. Rows of cancelled orders are flagged the same way.
 */
import { sql } from 'drizzle-orm';
import { readTransaction } from '../../../db/client';
import type { StaffRole } from '../../../db/schema';
import type { AppContext } from '../../context';
import { DomainError } from '../errors';
import type { Executor } from '../tx';
import type { DayRange } from './range';

export const KITCHEN_ROLES: readonly StaffRole[] = ['admin'];
/** Orders listed per page in "Every dish sent out"; the cards and tables above always cover the whole range. */
export const SENT_PAGE_SIZE = 50;

export type LineFlag = 'deleted_order' | 'deleted_item' | 'cancelled_order';

export interface CookedRow {
  menuItemId: number;
  name: string;
  quantity: number;
  avgSeconds: number | null;
  slowestSeconds: number | null;
}

export interface CompareRow {
  menuItemId: number;
  name: string;
  cooked: number;
  sold: number;
  difference: number;
}

export interface SentLine {
  id: number;
  name: string;
  quantity: number;
  prepSeconds: number | null;
  readyBy: string;
  readyAt: string;
  flags: LineFlag[];
}

export interface SentOrder {
  orderId: number;
  table: string;
  lastReadyAt: string;
  lines: SentLine[];
  quantity: number;
  avgSeconds: number | null;
  slowestSeconds: number | null;
  slowestName: string | null;
  markedBy: string[];
}

export interface KitchenReport {
  range: DayRange;
  cards: { itemsCooked: number; dishes: number; ordersServed: number; avgSeconds: number | null; sold: number; difference: number };
  cooked: CookedRow[];
  compare: { rows: CompareRow[]; differences: number; onlyDifferences: boolean };
  flagged: { deletedOrder: number; deletedItem: number; cancelledOrder: number };
  sent: { page: number; pageCount: number; first: number; last: number; total: number; orders: SentOrder[] };
}

interface Viewer {
  id: number;
  role: StaffRole;
}

export async function kitchenReport(app: AppContext, viewer: Viewer, range: DayRange, opts: { onlyDifferences?: boolean; page?: number } = {}): Promise<KitchenReport> {
  if (!KITCHEN_ROLES.includes(viewer.role)) throw new DomainError('not_allowed');
  return readTransaction(app.db, (db) => buildKitchenReport(db, range, opts));
}

async function buildKitchenReport(db: Executor, range: DayRange, opts: { onlyDifferences?: boolean; page?: number }): Promise<KitchenReport> {
  const [cardsRow] = (await db.execute<{ cooked: number; dishes: number; served: number; avg_seconds: number | null }>(sql`
    SELECT coalesce(sum(quantity), 0) AS cooked, count(DISTINCT menu_item_id) AS dishes, count(DISTINCT order_id) AS served, avg(prep_seconds) AS avg_seconds
      FROM kds_log WHERE ready_at >= ${range.from} AND ready_at < ${range.until}`)) as unknown as [{ cooked: number; dishes: number; served: number; avg_seconds: number | null }];

  const cooked = (
    await db.execute<{ id: number; name: string; quantity: number; avg_seconds: number | null; slowest: number | null }>(sql`
      SELECT menu_item_id AS id, (SELECT l2.item_name FROM kds_log l2 WHERE l2.menu_item_id = k.menu_item_id ORDER BY l2.id DESC LIMIT 1) AS name,
             sum(quantity) AS quantity, avg(prep_seconds) AS avg_seconds, max(prep_seconds) AS slowest
        FROM kds_log k WHERE ready_at >= ${range.from} AND ready_at < ${range.until} GROUP BY menu_item_id ORDER BY quantity DESC, name, menu_item_id`)
  ).map((r) => ({ menuItemId: r.id, name: r.name, quantity: r.quantity, avgSeconds: r.avg_seconds, slowestSeconds: r.slowest }));

  const soldRows = [
    ...(await db.execute<{ id: number; name: string; quantity: number }>(sql`
      SELECT i.menu_item_id AS id, (SELECT i2.item_name FROM order_items i2 WHERE i2.menu_item_id = i.menu_item_id ORDER BY i2.id DESC LIMIT 1) AS name, sum(i.quantity) AS quantity
        FROM order_items i JOIN orders o ON o.id = i.order_id
       WHERE o.status = 'completed' AND o.completed_at >= ${range.from} AND o.completed_at < ${range.until} AND i.kds_status <> 'none' AND i.menu_item_id IS NOT NULL
       GROUP BY i.menu_item_id ORDER BY i.menu_item_id`)),
  ];
  const sold = new Map(soldRows.map((r) => [r.id, r]));

  const compareById = new Map<number, CompareRow>();
  for (const c of cooked) compareById.set(c.menuItemId, { menuItemId: c.menuItemId, name: c.name, cooked: c.quantity, sold: sold.get(c.menuItemId)?.quantity ?? 0, difference: 0 });
  for (const s of soldRows) if (!compareById.has(s.id)) compareById.set(s.id, { menuItemId: s.id, name: s.name, cooked: 0, sold: s.quantity, difference: 0 });
  const allCompare = [...compareById.values()]
    .map((r) => ({ ...r, difference: r.cooked - r.sold }))
    .sort((a, b) => Number(b.difference !== 0) - Number(a.difference !== 0) || Math.abs(b.difference) - Math.abs(a.difference) || a.name.localeCompare(b.name));
  const onlyDifferences = opts.onlyDifferences === true;
  const totalSold = soldRows.reduce((a, r) => a + r.quantity, 0);

  const [flagged] = (await db.execute<{ deleted_order: number; deleted_item: number; cancelled_order: number }>(sql`
    SELECT count(*) FILTER (WHERE o.id IS NULL) AS deleted_order, count(*) FILTER (WHERE i.id IS NULL) AS deleted_item, count(*) FILTER (WHERE o.status = 'cancelled') AS cancelled_order
      FROM kds_log k LEFT JOIN orders o ON o.id = k.order_id LEFT JOIN order_items i ON i.id = k.order_item_id
     WHERE k.ready_at >= ${range.from} AND k.ready_at < ${range.until}`)) as unknown as [{ deleted_order: number; deleted_item: number; cancelled_order: number }];

  const total = cardsRow!.served;
  const pageCount = Math.max(1, Math.ceil(total / SENT_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(opts.page ?? 1) || 1), pageCount);
  const groups = [
    ...(await db.execute<{ id: number; last: string }>(sql`
      SELECT order_id AS id, max(ready_at) AS last FROM kds_log WHERE ready_at >= ${range.from} AND ready_at < ${range.until}
       GROUP BY order_id ORDER BY last DESC, order_id DESC LIMIT ${SENT_PAGE_SIZE} OFFSET ${(page - 1) * SENT_PAGE_SIZE}`)),
  ];

  const orders: SentOrder[] = [];
  if (groups.length) {
    const ids = sql.join(groups.map((g) => sql`${g.id}`), sql`, `);
    const lines = [
      ...(await db.execute<{
        id: number;
        order_id: number;
        table_no: string;
        item_name: string;
        quantity: number;
        prep_seconds: number | null;
        ready_by: string;
        ready_at: string;
        o_id: number | null;
        o_status: string | null;
        i_id: number | null;
      }>(sql`
        SELECT k.id, k.order_id, k.table_no, k.item_name, k.quantity, k.prep_seconds, k.ready_by, k.ready_at, o.id AS o_id, o.status AS o_status, i.id AS i_id
          FROM kds_log k LEFT JOIN orders o ON o.id = k.order_id LEFT JOIN order_items i ON i.id = k.order_item_id
         WHERE k.ready_at >= ${range.from} AND k.ready_at < ${range.until} AND k.order_id IN (${ids}) ORDER BY k.ready_at, k.id`)),
    ];
    const byOrder = new Map<number, typeof lines>();
    for (const l of lines) byOrder.set(l.order_id, [...(byOrder.get(l.order_id) ?? []), l]);
    for (const g of groups) {
      const rows = byOrder.get(g.id) ?? [];
      const preps = rows.filter((r) => r.prep_seconds !== null);
      const slowest = preps.reduce<(typeof rows)[number] | null>((best, r) => (best === null || r.prep_seconds! > best.prep_seconds! ? r : best), null);
      orders.push({
        orderId: g.id,
        table: rows[0]?.table_no ?? '',
        lastReadyAt: g.last,
        quantity: rows.reduce((a, r) => a + r.quantity, 0),
        avgSeconds: preps.length ? preps.reduce((a, r) => a + r.prep_seconds!, 0) / preps.length : null,
        slowestSeconds: slowest?.prep_seconds ?? null,
        slowestName: slowest?.item_name ?? null,
        markedBy: [...new Set(rows.map((r) => r.ready_by))],
        lines: rows.map((r) => ({
          id: r.id,
          name: r.item_name,
          quantity: r.quantity,
          prepSeconds: r.prep_seconds,
          readyBy: r.ready_by,
          readyAt: r.ready_at,
          flags: [...(r.o_id === null ? (['deleted_order'] as const) : []), ...(r.i_id === null ? (['deleted_item'] as const) : []), ...(r.o_status === 'cancelled' ? (['cancelled_order'] as const) : [])],
        })),
      });
    }
  }

  return {
    range,
    cards: { itemsCooked: cardsRow!.cooked, dishes: cardsRow!.dishes, ordersServed: cardsRow!.served, avgSeconds: cardsRow!.avg_seconds, sold: totalSold, difference: cardsRow!.cooked - totalSold },
    cooked,
    compare: { rows: onlyDifferences ? allCompare.filter((r) => r.difference !== 0) : allCompare, differences: allCompare.filter((r) => r.difference !== 0).length, onlyDifferences },
    flagged: { deletedOrder: flagged!.deleted_order, deletedItem: flagged!.deleted_item, cancelledOrder: flagged!.cancelled_order },
    sent: { page, pageCount, first: total === 0 ? 0 : (page - 1) * SENT_PAGE_SIZE + 1, last: (page - 1) * SENT_PAGE_SIZE + orders.length, total, orders },
  };
}
