/** Kitchen writes: mark items ready, bring them back, and delete a kitchen-log line. */
import { and, desc, eq, ne } from 'drizzle-orm';
import { kdsLog, orderItems, orders } from '../../db/schema';
import type { AppContext } from '../context';
import type { SessionStaff } from '../auth/sessions';
import { DomainError } from './errors';
import { secondsSince } from './time';
import type { Executor } from './tx';

type ItemRow = typeof orderItems.$inferSelect;

function markReady(tx: Executor, item: ItemRow, tableNo: string, actor: SessionStaff, now: Date): void {
  if (item.kdsStatus === 'ready') return; // already done: no second log line
  const readyAt = now.toISOString();
  tx.update(orderItems).set({ kdsStatus: 'ready', kdsReadyAt: readyAt, kdsReadyBy: actor.name }).where(eq(orderItems.id, item.id)).run();
  tx.insert(kdsLog)
    .values({
      orderId: item.orderId,
      orderItemId: item.id,
      menuItemId: item.menuItemId ?? 0,
      tableNo,
      itemName: item.itemName,
      quantity: item.quantity,
      sentAt: item.kdsSentAt,
      readyAt,
      prepSeconds: secondsSince(item.kdsSentAt, now),
      readyBy: actor.name,
    })
    .run();
}

/** Back to pending, and drop the item's latest log line so the kitchen reports stay true. */
function undoReady(tx: Executor, item: ItemRow): void {
  if (item.kdsStatus !== 'ready') return;
  tx.update(orderItems).set({ kdsStatus: 'pending', kdsReadyAt: null, kdsReadyBy: null }).where(eq(orderItems.id, item.id)).run();
  const latest = tx
    .select({ id: kdsLog.id })
    .from(kdsLog)
    .where(eq(kdsLog.orderItemId, item.id))
    .orderBy(desc(kdsLog.id))
    .limit(1)
    .get();
  if (latest) tx.delete(kdsLog).where(eq(kdsLog.id, latest.id)).run();
}

export type KdsReadyInput = { orderItemId: number; ready: boolean } | { orderId: number; ready: false };

/** Returns `order_done`: every kitchen item of the order is ready. */
export function setKitchenReady(app: AppContext, actor: SessionStaff, input: KdsReadyInput): { order_done: boolean } {
  return app.db.transaction((tx) => {
    const now = app.now();
    let orderId: number;
    if ('orderItemId' in input) {
      const item = tx.select().from(orderItems).where(eq(orderItems.id, input.orderItemId)).get();
      if (!item) throw new DomainError('order_not_editable');
      orderId = item.orderId;
      const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
      if (!order || order.status !== 'pending') throw new DomainError('order_not_editable');
      if (item.kdsStatus === 'none') throw new DomainError('not_a_kitchen_item');
      if (input.ready) markReady(tx, item, order.tableNo, actor, now);
      else undoReady(tx, item);
    } else {
      orderId = input.orderId;
      const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
      if (!order || order.status !== 'pending') throw new DomainError('order_not_editable');
      for (const item of tx.select().from(orderItems).where(and(eq(orderItems.orderId, orderId), ne(orderItems.kdsStatus, 'none'))).all()) {
        undoReady(tx, item);
      }
    }
    const kitchen = tx.select({ status: orderItems.kdsStatus }).from(orderItems).where(and(eq(orderItems.orderId, orderId), ne(orderItems.kdsStatus, 'none'))).all();
    return { order_done: kitchen.length > 0 && kitchen.every((k) => k.status === 'ready') };
  });
}

/** Delete one kitchen-log line (kitchen report "quick remove"). */
export function removeKdsLogLine(app: AppContext, logId: number): void {
  const result = app.db.delete(kdsLog).where(eq(kdsLog.id, logId)).run();
  if (result.changes === 0) throw new DomainError('not_found');
}
