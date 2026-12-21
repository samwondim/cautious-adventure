/**
 * Auto-log (PORT_PLAN.md section 6.4): one JSON line per completed or cancelled
 * order, appended to `<storageDir>/backups/autolog-YYYY-MM.jsonl` (Addis month).
 *
 * A line is `{ v, at, event, by, order, items, receipts }`, where `order`, `items`
 * and `receipts` are rows in the legacy snapshot format, so a line holds everything
 * needed to rebuild the order, its payment and its receipt records.
 *
 * Each line is written with one append-mode write call, so concurrent writers cannot
 * interleave inside a line. Nothing here may fail the request that closed the order.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { appendFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { backups, menuItems, orderItems, orders, paymentReceipts } from '../../db/schema';
import { legacyGeneratedAt } from '../import/convert';
import type { AppContext } from '../context';
import { backupsDir, ensureBackupsDir } from './backup';
import { orderItemToLegacy, orderToLegacy, receiptToLegacy } from './backup-format';
import type { OrderClosedEvent } from './order-hooks';

export const AUTOLOG_VERSION = 1;

/** `autolog-2026-12.jsonl`, for the Addis month containing `now`. */
export const autologFileName = (now: Date): string => `autolog-${legacyGeneratedAt(now).slice(0, 7)}.jsonl`;

export function appendAutolog(app: AppContext, event: OrderClosedEvent): void {
  const order = app.db.select().from(orders).where(eq(orders.id, event.orderId)).get();
  if (!order) throw new Error(`order ${event.orderId} not found`);
  const items = app.db.select().from(orderItems).where(eq(orderItems.orderId, order.id)).orderBy(orderItems.id).all();
  const receipts = app.db.select().from(paymentReceipts).where(eq(paymentReceipts.orderId, order.id)).orderBy(paymentReceipts.id).all();
  const linked = [...new Set(items.map((i) => i.menuItemId).filter((id): id is number => id !== null))];
  const liveMenuIds = new Set(
    linked.length
      ? app.db.select({ id: menuItems.id }).from(menuItems).where(and(inArray(menuItems.id, linked), isNull(menuItems.deletedAt))).all().map((r) => r.id)
      : [],
  );

  const now = app.now();
  const line =
    JSON.stringify({
      v: AUTOLOG_VERSION,
      at: legacyGeneratedAt(now),
      event: event.outcome,
      by: { id: event.staffId, name: event.staffName },
      order: orderToLegacy(order),
      items: items.map((i) => orderItemToLegacy(i, liveMenuIds)),
      receipts: receipts.map(receiptToLegacy),
    }) + '\n';

  ensureBackupsDir(app);
  const fileName = autologFileName(now);
  const file = path.join(backupsDir(app), fileName);
  appendFileSync(file, line, { encoding: 'utf8', mode: 0o600, flag: 'a' });

  // One `backups` row per month file; its size follows the file. Node runs this synchronously, so check-then-insert cannot race.
  const sizeBytes = statSync(file).size;
  const existing = app.db.select({ id: backups.id }).from(backups).where(and(eq(backups.kind, 'autolog'), eq(backups.file, fileName))).get();
  if (existing) app.db.update(backups).set({ sizeBytes }).where(eq(backups.id, existing.id)).run();
  else app.db.insert(backups).values({ kind: 'autolog', file: fileName, sizeBytes, createdAt: now.toISOString() }).run();
}
