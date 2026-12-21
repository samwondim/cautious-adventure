/**
 * The legacy snapshot format, written from the new database: the exact reverse
 * of the import (src/server/import/run-import.ts).
 *
 * Output shape (what `import-snapshot` reads, and what the PHP system wrote):
 *   { "generated_at": "2026-12-18T11:00:32+03:00", "tables": { orders, order_items, menu_items,
 *     requests, settings, kds_log, payment_receipts } }
 * pretty-printed with 4 spaces, raw UTF-8 and unescaped slashes, rows in id order
 * (settings in key order), money as decimal strings, datetimes as Addis local
 * time, flags as 0/1.
 *
 * What the legacy format cannot carry is left out here and kept by the SQLite
 * copy written next to every snapshot (see backup.ts):
 *   - staff, sessions, login log and attempts, `order_events`, categories;
 *   - `orders.cancelled_at` and `orders.cancelled_by_id` (the legacy columns were never filled, and the
 *     importer could not rebuild a staff row for an ID that only ever cancelled orders);
 *   - a `waiter_id` or `completed_by_id` whose name is missing (the importer rebuilds staff from IDs and names);
 *   - soft-deleted menu items. The legacy system hard-deleted them and left `order_items.menu_item_id` empty,
 *     so the export does the same instead of bringing a deleted dish back onto the menu.
 *
 * Secrets: PIN hashes and sessions are never here. The settings `master_reset_pin_hash` and `scan_key`
 * are left out unless the caller asks for them (`includeSecretSettings`, used by nothing that is served).
 */
import { asc } from 'drizzle-orm';
import type { Db } from '../../db/client';
import * as s from '../../db/schema';
import {
  centsToDecimal,
  centsToDecimalOrNull,
  legacyGeneratedAt,
  toFlag,
  utcToAddis,
  utcToAddisOrNull,
} from '../import/convert';
import type {
  LegacyKdsLog,
  LegacyMenuItem,
  LegacyOrder,
  LegacyOrderItem,
  LegacyPaymentReceipt,
  LegacyRequest,
  LegacySetting,
  LegacySnapshot,
} from '../import/snapshot';

/** Settings that must never leave the server inside a downloadable file. */
export const SECRET_SETTING_KEYS: readonly string[] = ['master_reset_pin_hash', 'scan_key'];

export type OrderRow = typeof s.orders.$inferSelect;
export type OrderItemRow = typeof s.orderItems.$inferSelect;
export type ReceiptRow = typeof s.paymentReceipts.$inferSelect;

export function orderToLegacy(o: OrderRow): LegacyOrder {
  return {
    id: o.id,
    table_no: o.tableNo,
    status: o.status,
    source: o.source,
    payment_methods: o.paymentMethods,
    payment_method_1: o.paymentMethod1,
    payment_amount_1: centsToDecimalOrNull(o.paymentAmount1Cents),
    payment_method_2: o.paymentMethod2,
    payment_amount_2: centsToDecimalOrNull(o.paymentAmount2Cents),
    tip: centsToDecimal(o.tipCents),
    tip_note: o.tipNote,
    items_total: centsToDecimal(o.itemsTotalCents),
    grand_total: centsToDecimal(o.grandTotalCents),
    created_at: utcToAddis(o.createdAt),
    completed_at: utcToAddisOrNull(o.completedAt),
    tip_waiter: o.tipWaiter,
    completed_by_id: o.completedByName === null ? null : o.completedById,
    cancelled_by_id: null,
    completed_by_name: o.completedByName,
    waiter_id: o.waiterName === null ? null : o.waiterId,
    waiter_name: o.waiterName,
    receipts_purged: toFlag(o.receiptsPurged),
    receipt_sent_at: utcToAddisOrNull(o.receiptSentAt),
    receipt_sent_by: o.receiptSentBy,
    owner_added: toFlag(o.ownerAdded),
  };
}

/** `existingMenuIds`: ids of the menu items the snapshot will contain. A link to any other item is cleared, as the legacy system did. */
export function orderItemToLegacy(i: OrderItemRow, existingMenuIds: ReadonlySet<number>): LegacyOrderItem {
  return {
    id: i.id,
    order_id: i.orderId,
    menu_item_id: i.menuItemId !== null && existingMenuIds.has(i.menuItemId) ? i.menuItemId : null,
    item_name: i.itemName,
    price: centsToDecimal(i.priceCents),
    quantity: i.quantity,
    kds_status: i.kdsStatus,
    kds_ready_at: utcToAddisOrNull(i.kdsReadyAt),
    kds_ready_by: i.kdsReadyBy,
    kds_sent_at: utcToAddis(i.kdsSentAt),
  };
}

export function receiptToLegacy(r: ReceiptRow): LegacyPaymentReceipt {
  return {
    id: r.id,
    order_id: r.orderId,
    method: r.method,
    image_path: r.imagePath,
    amount: centsToDecimalOrNull(r.amountCents),
    payer_name: r.payerName,
    receiver_name: r.receiverName,
    reference_no: r.referenceNo,
    detected_bank: r.detectedBank,
    expected_amount: centsToDecimal(r.expectedAmountCents),
    ocr_status: r.ocrStatus,
    ocr_edited: toFlag(r.ocrEdited),
    confirmed: toFlag(r.confirmed),
    captured_by_id: r.capturedById,
    captured_by_name: r.capturedByName,
    created_at: utcToAddis(r.createdAt),
    confirmed_at: utcToAddisOrNull(r.confirmedAt),
    ocr_uncertain: toFlag(r.ocrUncertain),
    receipt_time: utcToAddisOrNull(r.receiptTime),
    receipt_time_ocr: utcToAddisOrNull(r.receiptTimeOcr),
    captured_at: utcToAddis(r.capturedAt),
    time_status: r.timeStatus,
    time_diff_sec: r.timeDiffSec,
    time_edited: toFlag(r.timeEdited),
    time_override: toFlag(r.timeOverride),
    order_deleted: toFlag(r.orderDeleted),
    kept_table_no: r.keptTableNo,
    kept_waiter_name: r.keptWaiterName,
    kept_completed_by_name: r.keptCompletedByName,
    kept_completed_at: utcToAddisOrNull(r.keptCompletedAt),
    kept_grand_total: centsToDecimalOrNull(r.keptGrandTotalCents),
  };
}

function menuItemToLegacy(m: typeof s.menuItems.$inferSelect): LegacyMenuItem {
  return {
    id: m.id,
    name: m.name,
    price: centsToDecimal(m.priceCents),
    category: m.category,
    description: m.description,
    in_stock: toFlag(m.inStock),
    sort_order: m.sortOrder,
    created_at: utcToAddis(m.createdAt),
    show_public: toFlag(m.showPublic),
    image: m.image,
    kds_color: m.kdsColor,
    kds_enabled: toFlag(m.kdsEnabled),
    kds_takeaway: toFlag(m.kdsTakeaway),
  };
}

function kdsLogToLegacy(k: typeof s.kdsLog.$inferSelect): LegacyKdsLog {
  return {
    id: k.id,
    order_id: k.orderId,
    order_item_id: k.orderItemId,
    menu_item_id: k.menuItemId,
    table_no: k.tableNo,
    item_name: k.itemName,
    quantity: k.quantity,
    sent_at: utcToAddis(k.sentAt),
    ready_at: utcToAddis(k.readyAt),
    prep_seconds: k.prepSeconds,
    ready_by: k.readyBy,
  };
}

function requestToLegacy(r: typeof s.requests.$inferSelect): LegacyRequest {
  return { id: r.id, type: r.type, table_no: r.tableNo, created_at: utcToAddis(r.createdAt), cleared_at: utcToAddisOrNull(r.clearedAt) };
}

export interface BuildOptions {
  now: Date;
  /** Keep `master_reset_pin_hash` and `scan_key`. Only for files that stay on the server. Default false. */
  includeSecretSettings?: boolean;
}

/** Read every legacy table. Callers that need a consistent view run this inside one read transaction, or on a private copy. */
export function buildLegacySnapshot(db: Db, opts: BuildOptions): LegacySnapshot {
  const menu = db.select().from(s.menuItems).orderBy(asc(s.menuItems.id)).all().filter((m) => m.deletedAt === null);
  const menuIds = new Set(menu.map((m) => m.id));
  const settingRows: LegacySetting[] = db
    .select()
    .from(s.settings)
    .orderBy(asc(s.settings.key))
    .all()
    .filter((r) => opts.includeSecretSettings || !SECRET_SETTING_KEYS.includes(r.key))
    .map((r) => ({ setting_key: r.key, setting_value: r.value }));

  return {
    generated_at: legacyGeneratedAt(opts.now),
    tables: {
      orders: db.select().from(s.orders).orderBy(asc(s.orders.id)).all().map(orderToLegacy),
      order_items: db.select().from(s.orderItems).orderBy(asc(s.orderItems.id)).all().map((i) => orderItemToLegacy(i, menuIds)),
      menu_items: menu.map(menuItemToLegacy),
      requests: db.select().from(s.requests).orderBy(asc(s.requests.id)).all().map(requestToLegacy),
      settings: settingRows,
      kds_log: db.select().from(s.kdsLog).orderBy(asc(s.kdsLog.id)).all().map(kdsLogToLegacy),
      payment_receipts: db.select().from(s.paymentReceipts).orderBy(asc(s.paymentReceipts.id)).all().map(receiptToLegacy),
    },
  };
}

/** The file text: the legacy layout (4-space indent, raw UTF-8, unescaped slashes), which `JSON.stringify` produces by default. */
export function serializeSnapshot(snapshot: LegacySnapshot): string {
  return JSON.stringify(snapshot, null, 4);
}
