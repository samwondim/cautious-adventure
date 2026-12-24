import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Executor } from './tx';
import { readTransaction } from '../../db/client';
import { menuItems, orderItems, orders } from '../../db/schema';
import type { AppContext } from '../context';
import { secondsSince } from './time';

export const RECENT_WINDOW_MS = 2 * 60 * 60 * 1000;
export const RECENT_LIMIT = 30;

export interface KdsOrderJson {
  id: number;
  table_no: string;
  created_at: string;
  age_seconds: number;
  waiter_name: string | null;
  items: { id: number; item_name: string; quantity: number; kds_status: string; kds_color: string | null; wait_seconds: number }[];
}

/**
 * Open tickets for the kitchen screen: pending orders with at least one item
 * still to cook. The ticket lists that order's kitchen items, cooked or not,
 * so a half-finished ticket still shows what is done.
 */
export function listKitchenOrders(app: AppContext): Promise<KdsOrderJson[]> {
  return readTransaction(app.db, (db) => kitchenOrders(db, app.now()));
}

async function kitchenOrders(db: Executor, now: Date): Promise<KdsOrderJson[]> {
  const open = (await db
    .select({ id: orderItems.orderId })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(orders.status, 'pending'), eq(orderItems.kdsStatus, 'pending')))
    .groupBy(orderItems.orderId))
    .map((r) => r.id);
  if (!open.length) return [];

  const rows = await db.select().from(orders).where(inArray(orders.id, open)).orderBy(asc(orders.createdAt), asc(orders.id));
  const items = await db
    .select({ item: orderItems, color: menuItems.kdsColor })
    .from(orderItems)
    .leftJoin(menuItems, eq(menuItems.id, orderItems.menuItemId))
    .where(and(inArray(orderItems.orderId, open), ne(orderItems.kdsStatus, 'none')))
    .orderBy(asc(orderItems.id));

  return rows.map((o) => ({
    id: o.id,
    table_no: o.tableNo,
    created_at: o.createdAt,
    age_seconds: secondsSince(o.createdAt, now),
    waiter_name: o.waiterName,
    items: items
      .filter((r) => r.item.orderId === o.id)
      .map(({ item, color }) => ({
        id: item.id,
        item_name: item.itemName,
        quantity: item.quantity,
        kds_status: item.kdsStatus,
        kds_color: color,
        wait_seconds: secondsSince(item.kdsSentAt, now),
      })),
  }));
}

export interface KdsRecentJson {
  id: number;
  table_no: string;
  waiter_name: string | null;
  ready_at: string;
  ago_seconds: number;
  can_undo: boolean;
  items: { id: number; item_name: string; quantity: number }[];
}

/**
 * Orders the kitchen finished lately: every kitchen item is ready and the last
 * one became ready within two hours. Newest first, at most 30. Cancelled
 * orders are left out. `can_undo` is true while the cashier has not closed the order.
 */
export function listRecentlyReady(app: AppContext): Promise<KdsRecentJson[]> {
  return readTransaction(app.db, (db) => recentlyReady(db, app.now()));
}

async function recentlyReady(db: Executor, now: Date): Promise<KdsRecentJson[]> {
  const cutoff = new Date(now.getTime() - RECENT_WINDOW_MS).toISOString();
  const lastReady = sql<string>`max(${orderItems.kdsReadyAt})`;

  const finished = await db
    .select({ orderId: orderItems.orderId, readyAt: lastReady })
    .from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(ne(orderItems.kdsStatus, 'none'), ne(orders.status, 'cancelled')))
    .groupBy(orderItems.orderId)
    .having(and(sql`count(*) FILTER (WHERE ${orderItems.kdsStatus} = 'pending') = 0`, sql`${lastReady} >= ${cutoff}`))
    .orderBy(desc(lastReady), desc(orderItems.orderId))
    .limit(RECENT_LIMIT);
  if (!finished.length) return [];

  const ids = finished.map((f) => f.orderId);
  const orderRows = new Map((await db.select().from(orders).where(inArray(orders.id, ids))).map((o) => [o.id, o]));
  const items = await db
    .select({ id: orderItems.id, orderId: orderItems.orderId, itemName: orderItems.itemName, quantity: orderItems.quantity })
    .from(orderItems)
    .where(and(inArray(orderItems.orderId, ids), ne(orderItems.kdsStatus, 'none')))
    .orderBy(asc(orderItems.id));

  return finished.map((f) => {
    const o = orderRows.get(f.orderId)!;
    return {
      id: o.id,
      table_no: o.tableNo,
      waiter_name: o.waiterName,
      ready_at: f.readyAt,
      ago_seconds: secondsSince(f.readyAt, now),
      can_undo: o.status === 'pending',
      items: items.filter((i) => i.orderId === o.id).map((i) => ({ id: i.id, item_name: i.itemName, quantity: i.quantity })),
    };
  });
}
