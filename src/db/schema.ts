/**
 * Origin Restaurant schema (SQLite, Drizzle).
 *
 * Conventions (see PORT_PLAN.md section 4):
 * - Money is integer cents in `*_cents` columns.
 * - Datetimes are UTC ISO-8601 strings (`2026-09-10T13:06:13.000Z`).
 * - Table and column names follow the legacy MySQL schema where possible so the
 *   legacy JSON contract maps one-to-one.
 */
import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

const bool = (name: string) => integer(name, { mode: 'boolean' });
const nowUtc = sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`;

export const STAFF_ROLES = ['admin', 'cashier', 'waitress', 'kitchen'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const staff = sqliteTable(
  'staff',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull(),
    pinHash: text('pin_hash'),
    role: text('role', { enum: STAFF_ROLES }).notNull(),
    color: text('color'),
    active: bool('active').notNull().default(false),
    lastLoginAt: text('last_login_at'),
    lastActiveAt: text('last_active_at'),
    createdAt: text('created_at').notNull().default(nowUtc),
    deletedAt: text('deleted_at'),
  },
  (t) => [uniqueIndex('staff_name_unique').on(t.name)],
);

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(), // SHA-256 of the cookie token, never the token itself
    staffId: integer('staff_id').notNull().references(() => staff.id),
    createdAt: text('created_at').notNull().default(nowUtc),
    lastSeenAt: text('last_seen_at').notNull().default(nowUtc),
    expiresAt: text('expires_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_staff_idx').on(t.staffId)],
);

export const LOGIN_EVENTS = ['login', 'logout', 'failed'] as const;

export const loginLog = sqliteTable(
  'login_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: text('at').notNull().default(nowUtc),
    event: text('event', { enum: LOGIN_EVENTS }).notNull(),
    staffId: integer('staff_id').references(() => staff.id),
    username: text('username'),
    device: text('device'),
    ip: text('ip'),
    note: text('note'),
  },
  (t) => [index('login_log_at_idx').on(t.at)],
);

export const loginAttempts = sqliteTable(
  'login_attempts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    key: text('key').notNull(), // `user:<name>` or `ip:<addr>`
    at: text('at').notNull().default(nowUtc),
  },
  (t) => [index('login_attempts_key_at_idx').on(t.key, t.at)],
);

export const menuCategories = sqliteTable('menu_categories', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull().unique(),
  sortOrder: integer('sort_order').notNull().default(0),
  sendsToKitchen: bool('sends_to_kitchen').notNull().default(true),
});

export const menuItems = sqliteTable('menu_items', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  priceCents: integer('price_cents').notNull(),
  category: text('category').notNull(), // matches menu_categories.name
  description: text('description').notNull().default(''),
  inStock: bool('in_stock').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  showPublic: bool('show_public').notNull().default(true),
  image: text('image'),
  kdsEnabled: bool('kds_enabled').notNull().default(false),
  kdsColor: text('kds_color'),
  kdsTakeaway: bool('kds_takeaway').notNull().default(false),
  createdAt: text('created_at').notNull().default(nowUtc),
  deletedAt: text('deleted_at'),
});

export const ORDER_STATUSES = ['pending', 'completed', 'cancelled'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const orders = sqliteTable(
  'orders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tableNo: text('table_no').notNull(),
    status: text('status', { enum: ORDER_STATUSES }).notNull(),
    source: text('source').notNull().default('manual'),
    paymentMethods: text('payment_methods'),
    paymentMethod1: text('payment_method_1'),
    paymentAmount1Cents: integer('payment_amount_1_cents'),
    paymentMethod2: text('payment_method_2'),
    paymentAmount2Cents: integer('payment_amount_2_cents'),
    tipCents: integer('tip_cents').notNull().default(0),
    tipNote: text('tip_note'),
    tipWaiter: text('tip_waiter'),
    itemsTotalCents: integer('items_total_cents').notNull(),
    grandTotalCents: integer('grand_total_cents').notNull(),
    createdAt: text('created_at').notNull().default(nowUtc),
    completedAt: text('completed_at'),
    completedById: integer('completed_by_id').references(() => staff.id),
    completedByName: text('completed_by_name'),
    cancelledAt: text('cancelled_at'),
    cancelledById: integer('cancelled_by_id').references(() => staff.id),
    waiterId: integer('waiter_id').references(() => staff.id),
    waiterName: text('waiter_name'),
    receiptSentAt: text('receipt_sent_at'),
    receiptSentBy: text('receipt_sent_by'),
    receiptsPurged: bool('receipts_purged').notNull().default(false),
    ownerAdded: bool('owner_added').notNull().default(false),
  },
  (t) => [
    index('orders_status_created_idx').on(t.status, t.createdAt),
    index('orders_waiter_status_idx').on(t.waiterId, t.status),
    index('orders_completed_at_idx').on(t.completedAt),
  ],
);

export const KDS_STATUSES = ['pending', 'ready', 'none'] as const;

export const orderItems = sqliteTable(
  'order_items',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id').notNull().references(() => orders.id),
    menuItemId: integer('menu_item_id').references(() => menuItems.id), // null for custom items
    itemName: text('item_name').notNull(),
    priceCents: integer('price_cents').notNull(),
    quantity: integer('quantity').notNull(),
    kdsStatus: text('kds_status', { enum: KDS_STATUSES }).notNull(),
    kdsSentAt: text('kds_sent_at').notNull().default(nowUtc),
    kdsReadyAt: text('kds_ready_at'),
    kdsReadyBy: text('kds_ready_by'),
  },
  (t) => [index('order_items_order_idx').on(t.orderId), index('order_items_kds_idx').on(t.kdsStatus)],
);

export const ORDER_EVENT_KINDS = ['item_removed', 'qty_reduced', 'order_rejected'] as const;

/** Removed items and rejected orders, for the "Removed Items" and "Rejected" report sections. */
export const orderEvents = sqliteTable(
  'order_events',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id').notNull().references(() => orders.id),
    orderItemId: integer('order_item_id'),
    kind: text('kind', { enum: ORDER_EVENT_KINDS }).notNull(),
    itemName: text('item_name'),
    quantity: integer('quantity'),
    valueCents: integer('value_cents').notNull().default(0),
    reason: text('reason'),
    staffId: integer('staff_id').references(() => staff.id),
    at: text('at').notNull().default(nowUtc),
  },
  (t) => [index('order_events_at_idx').on(t.at), index('order_events_order_idx').on(t.orderId)],
);

/** Kitchen timing history. Deliberately no foreign keys: legacy rows point at deleted orders and items. */
export const kdsLog = sqliteTable(
  'kds_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id').notNull(),
    orderItemId: integer('order_item_id').notNull(),
    menuItemId: integer('menu_item_id').notNull(),
    tableNo: text('table_no').notNull(),
    itemName: text('item_name').notNull(),
    quantity: integer('quantity').notNull(),
    sentAt: text('sent_at').notNull(),
    readyAt: text('ready_at').notNull(),
    prepSeconds: integer('prep_seconds'),
    readyBy: text('ready_by').notNull(),
  },
  (t) => [index('kds_log_ready_at_idx').on(t.readyAt)],
);

export const paymentReceipts = sqliteTable(
  'payment_receipts',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    orderId: integer('order_id').notNull().references(() => orders.id),
    method: text('method').notNull(),
    imagePath: text('image_path').notNull().unique(),
    expectedAmountCents: integer('expected_amount_cents').notNull(),
    capturedById: integer('captured_by_id').notNull().references(() => staff.id),
    capturedByName: text('captured_by_name').notNull(),
    createdAt: text('created_at').notNull().default(nowUtc),
    capturedAt: text('captured_at').notNull().default(nowUtc),
    confirmed: bool('confirmed').notNull().default(true),
    confirmedAt: text('confirmed_at'),
    // OCR fields, carried over but unused (every legacy row has ocr_status = 'off').
    ocrStatus: text('ocr_status').notNull().default('off'),
    ocrEdited: bool('ocr_edited').notNull().default(false),
    ocrUncertain: bool('ocr_uncertain').notNull().default(false),
    amountCents: integer('amount_cents'),
    payerName: text('payer_name'),
    receiverName: text('receiver_name'),
    referenceNo: text('reference_no'),
    detectedBank: text('detected_bank'),
    receiptTime: text('receipt_time'),
    receiptTimeOcr: text('receipt_time_ocr'),
    timeStatus: text('time_status'),
    timeDiffSec: integer('time_diff_sec'),
    timeEdited: bool('time_edited').notNull().default(false),
    timeOverride: bool('time_override').notNull().default(false),
    // Copy of the order kept when the order itself is deleted.
    orderDeleted: bool('order_deleted').notNull().default(false),
    keptTableNo: text('kept_table_no'),
    keptWaiterName: text('kept_waiter_name'),
    keptCompletedByName: text('kept_completed_by_name'),
    keptCompletedAt: text('kept_completed_at'),
    keptGrandTotalCents: integer('kept_grand_total_cents'),
  },
  (t) => [index('payment_receipts_order_idx').on(t.orderId)],
);

export const requests = sqliteTable('requests', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  type: text('type').notNull(),
  tableNo: text('table_no').notNull(),
  createdAt: text('created_at').notNull().default(nowUtc),
  clearedAt: text('cleared_at'),
});

export const settings = sqliteTable('settings', {
  key: text('setting_key').primaryKey(),
  value: text('setting_value').notNull(),
});

export const BACKUP_KINDS = ['snapshot', 'autolog'] as const;

export const backups = sqliteTable('backups', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  kind: text('kind', { enum: BACKUP_KINDS }).notNull(),
  file: text('file').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdAt: text('created_at').notNull().default(nowUtc),
});
