/** Kitchen writes: mark items ready, bring them back, and delete a kitchen-log line. */
import { writeTransaction } from '../../db/client';
import { and, desc, eq, ne } from 'drizzle-orm';
import { kdsLog, orderItems, orders } from '../../db/schema';
import type { AppContext } from '../context';
import type { SessionStaff } from '../auth/sessions';
import { DomainError } from './errors';
import { secondsSince } from './time';
import type { Executor } from './tx';

type ItemRow = typeof orderItems.$inferSelect;

async function markReady(tx: Executor, item: ItemRow, tableNo: string, actor: SessionStaff, now: Date): Promise<void> {
  if (item.kdsStatus === 'ready') return; // already done: no second log line
  const readyAt = now.toISOString();
  await tx.update(orderItems).set({ kdsStatus: 'ready', kdsReadyAt: readyAt, kdsReadyBy: actor.name }).where(eq(orderItems.id, item.id));
  await tx.insert(kdsLog)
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
    });
}

/** Back to pending, and drop the item's latest log line so the kitchen reports stay true. */
async function undoReady(tx: Executor, item: ItemRow): Promise<void> {
  if (item.kdsStatus !== 'ready') return;
  await tx.update(orderItems).set({ kdsStatus: 'pending', kdsReadyAt: null, kdsReadyBy: null }).where(eq(orderItems.id, item.id));
  const latest = (await tx
    .select({ id: kdsLog.id })
    .from(kdsLog)
    .where(eq(kdsLog.orderItemId, item.id))
    .orderBy(desc(kdsLog.id))
    .limit(1))[0];
  if (latest) await tx.delete(kdsLog).where(eq(kdsLog.id, latest.id));
}

export type KdsReadyInput = { orderItemId: number; ready: boolean } | { orderId: number; ready: false };

/** Returns `order_done`: every kitchen item of the order is ready. */
export async function setKitchenReady(app: AppContext, actor: SessionStaff, input: KdsReadyInput): Promise<{ order_done: boolean }> {
  return await writeTransaction(app.db, async (tx) => {
    const now = app.now();
    let orderId: number;
    if ('orderItemId' in input) {
      const item = (await tx.select().from(orderItems).where(eq(orderItems.id, input.orderItemId)))[0];
      if (!item) throw new DomainError('order_not_editable');
      orderId = item.orderId;
      const order = (await tx.select().from(orders).where(eq(orders.id, orderId)))[0];
      if (!order || order.status !== 'pending') throw new DomainError('order_not_editable');
      if (item.kdsStatus === 'none') throw new DomainError('not_a_kitchen_item');
      if (input.ready) await markReady(tx, item, order.tableNo, actor, now);
      else await undoReady(tx, item);
    } else {
      orderId = input.orderId;
      const order = (await tx.select().from(orders).where(eq(orders.id, orderId)))[0];
      if (!order || order.status !== 'pending') throw new DomainError('order_not_editable');
      for (const item of await tx.select().from(orderItems).where(and(eq(orderItems.orderId, orderId), ne(orderItems.kdsStatus, 'none')))) {
        await undoReady(tx, item);
      }
    }
    const kitchen = await tx.select({ status: orderItems.kdsStatus }).from(orderItems).where(and(eq(orderItems.orderId, orderId), ne(orderItems.kdsStatus, 'none')));
    return { order_done: kitchen.length > 0 && kitchen.every((k) => k.status === 'ready') };
  });
}

/** Delete one kitchen-log line (kitchen report "quick remove"). */
export async function removeKdsLogLine(app: AppContext, logId: number): Promise<void> {
  const result = await app.db.delete(kdsLog).where(eq(kdsLog.id, logId));
  if (result.count === 0) throw new DomainError('not_found');
}
