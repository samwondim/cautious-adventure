/**
 * Shape of the legacy backup snapshot (`snapshot_manual_*.json`), as observed in
 * the 2026-12-18 export. Objects are strict: a column the importer does not know
 * about fails validation instead of being silently dropped.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const decimal = z.string().regex(/^-?\d+(\.\d{1,2})?$/, 'decimal amount');
const datetime = z.string().regex(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, 'legacy datetime');
const flag = z.union([z.literal(0), z.literal(1)]);
const id = z.number().int().positive();

export const legacyOrder = z.strictObject({
  id,
  table_no: z.string(),
  status: z.enum(['pending', 'completed', 'cancelled']),
  source: z.string(),
  payment_methods: z.string().nullable(),
  payment_method_1: z.string().nullable(),
  payment_amount_1: decimal.nullable(),
  payment_method_2: z.string().nullable(),
  payment_amount_2: decimal.nullable(),
  tip: decimal,
  tip_note: z.string().nullable(),
  items_total: decimal,
  grand_total: decimal,
  created_at: datetime,
  completed_at: datetime.nullable(),
  tip_waiter: z.string().nullable(),
  completed_by_id: id.nullable(),
  cancelled_by_id: id.nullable(),
  completed_by_name: z.string().nullable(),
  waiter_id: id.nullable(),
  waiter_name: z.string().nullable(),
  receipts_purged: flag,
  receipt_sent_at: datetime.nullable(),
  receipt_sent_by: z.string().nullable(),
  owner_added: flag,
});

export const legacyOrderItem = z.strictObject({
  id,
  order_id: id,
  menu_item_id: id.nullable(),
  item_name: z.string(),
  price: decimal,
  quantity: z.number().int().positive(),
  kds_status: z.enum(['pending', 'ready', 'none']),
  kds_ready_at: datetime.nullable(),
  kds_ready_by: z.string().nullable(),
  kds_sent_at: datetime,
});

export const legacyMenuItem = z.strictObject({
  id,
  name: z.string(),
  price: decimal,
  category: z.string(),
  description: z.string(),
  in_stock: flag,
  sort_order: z.number().int(),
  created_at: datetime,
  show_public: flag,
  image: z.string().nullable(),
  kds_color: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable(),
  kds_enabled: flag,
  kds_takeaway: flag,
});

export const legacySetting = z.strictObject({
  setting_key: z.string(),
  setting_value: z.string(),
});

export const legacyKdsLog = z.strictObject({
  id,
  order_id: id,
  order_item_id: id,
  menu_item_id: id,
  table_no: z.string(),
  item_name: z.string(),
  quantity: z.number().int().positive(),
  sent_at: datetime,
  ready_at: datetime,
  prep_seconds: z.number().int().nullable(),
  ready_by: z.string(),
});

export const legacyPaymentReceipt = z.strictObject({
  id,
  order_id: id,
  method: z.string(),
  image_path: z.string().regex(/^rc_[A-Za-z0-9_]+\.(jpg|jpeg|png|webp)$/, 'receipt file name'),
  amount: decimal.nullable(),
  payer_name: z.string().nullable(),
  receiver_name: z.string().nullable(),
  reference_no: z.string().nullable(),
  detected_bank: z.string().nullable(),
  expected_amount: decimal,
  ocr_status: z.string(),
  ocr_edited: flag,
  confirmed: flag,
  captured_by_id: id,
  captured_by_name: z.string(),
  created_at: datetime,
  confirmed_at: datetime.nullable(),
  ocr_uncertain: flag,
  receipt_time: datetime.nullable(),
  receipt_time_ocr: datetime.nullable(),
  captured_at: datetime,
  time_status: z.string().nullable(),
  time_diff_sec: z.number().int().nullable(),
  time_edited: flag,
  time_override: flag,
  order_deleted: flag,
  kept_table_no: z.string().nullable(),
  kept_waiter_name: z.string().nullable(),
  kept_completed_by_name: z.string().nullable(),
  kept_completed_at: datetime.nullable(),
  kept_grand_total: decimal.nullable(),
});

/**
 * The legacy `requests` table had 0 rows in the export, so its real columns are unknown. The rows this
 * app writes into its own backups use the columns the cashier page reads plus the two timestamps.
 */
export const legacyRequest = z.strictObject({
  id,
  type: z.string(),
  table_no: z.string(),
  created_at: datetime,
  cleared_at: datetime.nullable(),
});

export const legacySnapshot = z.strictObject({
  generated_at: z.string(),
  tables: z.strictObject({
    orders: z.array(legacyOrder),
    order_items: z.array(legacyOrderItem),
    menu_items: z.array(legacyMenuItem),
    requests: z.array(legacyRequest),
    settings: z.array(legacySetting),
    kds_log: z.array(legacyKdsLog),
    payment_receipts: z.array(legacyPaymentReceipt),
  }),
});

export type LegacySnapshot = z.infer<typeof legacySnapshot>;
export type LegacyOrder = z.infer<typeof legacyOrder>;
export type LegacyOrderItem = z.infer<typeof legacyOrderItem>;
export type LegacyMenuItem = z.infer<typeof legacyMenuItem>;
export type LegacyKdsLog = z.infer<typeof legacyKdsLog>;
export type LegacyPaymentReceipt = z.infer<typeof legacyPaymentReceipt>;
export type LegacyRequest = z.infer<typeof legacyRequest>;
export type LegacySetting = z.infer<typeof legacySetting>;

export function loadSnapshot(file: string): LegacySnapshot {
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const parsed = legacySnapshot.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 10).map((i) => `  ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Snapshot does not match the expected shape:\n${issues.join('\n')}`);
  }
  return parsed.data;
}
