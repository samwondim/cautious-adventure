import { and, asc, desc, eq, gte, inArray, lt } from 'drizzle-orm';
import type { Executor } from './tx';
import { readTransaction } from '../../db/client';
import { orderItems, orders, paymentReceipts, type StaffRole } from '../../db/schema';
import type { AppContext } from '../context';
import { getSetting } from './settings';
import { loadReceiptRules, orderNeedsReceipt } from './receipt-rules';
import { addisDayRange, birr, secondsSince } from './time';

/** Who is asking. A waitress only ever sees her own orders. */
export interface Viewer {
  id: number;
  role: StaffRole;
}

const ownOnly = (viewer: Viewer) => (viewer.role === 'waitress' ? eq(orders.waiterId, viewer.id) : undefined);

export interface PendingOrderJson {
  id: number;
  table_no: string;
  created_at: string;
  age_seconds: number;
  source: string;
  waiter_name: string | null;
  needs_receipt: boolean;
  receipt_sent_at: string | null;
  receipt_sent_by: string | null;
  receipts: { id: number; method: string }[];
  items: { id: number; item_name: string; price: number; quantity: number; kds_status: string }[];
}

/** Pending orders with their items and receipts, oldest first. */
export function listPendingOrders(app: AppContext, viewer: Viewer): Promise<{ waitress_manual: boolean; orders: PendingOrderJson[] }> {
  return readTransaction(app.db, (db) => pendingOrders(db, viewer, app.now()));
}

async function pendingOrders(db: Executor, viewer: Viewer, now: Date): Promise<{ waitress_manual: boolean; orders: PendingOrderJson[] }> {
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.status, 'pending'), ownOnly(viewer)))
    .orderBy(asc(orders.createdAt), asc(orders.id));
  const ids = rows.map((o) => o.id);
  const items = ids.length ? await db.select().from(orderItems).where(inArray(orderItems.orderId, ids)).orderBy(asc(orderItems.id)) : [];
  const receipts = ids.length
    ? await db
        .select({ id: paymentReceipts.id, orderId: paymentReceipts.orderId, method: paymentReceipts.method })
        .from(paymentReceipts)
        .where(inArray(paymentReceipts.orderId, ids))
        .orderBy(asc(paymentReceipts.id))
    : [];
  const rules = await loadReceiptRules(db);

  return {
    waitress_manual: await getSetting(db, 'waitress_manual_order') === '1',
    orders: rows.map((o) => ({
      id: o.id,
      table_no: o.tableNo,
      created_at: o.createdAt,
      age_seconds: secondsSince(o.createdAt, now),
      source: o.source,
      waiter_name: o.waiterName,
      needs_receipt: orderNeedsReceipt(o.tableNo, rules),
      receipt_sent_at: o.receiptSentAt,
      receipt_sent_by: o.receiptSentBy,
      receipts: receipts.filter((r) => r.orderId === o.id).map((r) => ({ id: r.id, method: r.method })),
      items: items
        .filter((i) => i.orderId === o.id)
        .map((i) => ({ id: i.id, item_name: i.itemName, price: birr(i.priceCents), quantity: i.quantity, kds_status: i.kdsStatus })),
    })),
  };
}

export interface CompletedOrderJson {
  id: number;
  table_no: string;
  waiter_name: string | null;
  completed_at: string | null;
}

/** Orders completed during the current Addis calendar day, newest first. */
export async function listCompletedToday(app: AppContext, viewer: Viewer): Promise<CompletedOrderJson[]> {
  const day = addisDayRange(app.now());
  return (await app.db
    .select({ id: orders.id, tableNo: orders.tableNo, waiterName: orders.waiterName, completedAt: orders.completedAt })
    .from(orders)
    .where(and(eq(orders.status, 'completed'), gte(orders.completedAt, day.start), lt(orders.completedAt, day.end), ownOnly(viewer)))
    .orderBy(desc(orders.completedAt), desc(orders.id)))
    .map((o) => ({ id: o.id, table_no: o.tableNo, waiter_name: o.waiterName, completed_at: o.completedAt }));
}
