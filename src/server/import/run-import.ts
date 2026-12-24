/**
 * Snapshot -> PostgreSQL import (PORT_PLAN.md section 5.1).
 *
 * Never touches a database that holds data, or an existing storage folder: the rows are written and checked in one
 * transaction and the photos into a temporary folder, and both are put in place only when everything succeeded.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { migrateDb, writeTransaction, type Db, type Tx } from '../../db/client';
import * as s from '../../db/schema';
import { addisToUtc, addisToUtcOrNull, decimalToCents, decimalToCentsOrNull, flag } from './convert';
import { DEFAULT_SETTINGS, encodeSetting, orderCategories } from './defaults';
import type { LegacySnapshot } from './snapshot';
import { collectSightings, rebuildStaff, type RebuiltStaff } from './staff';

export interface ImportOptions {
  snapshot: LegacySnapshot;
  receiptsDir: string;
  /** The database to build. It is migrated, and must not hold any of the imported data. */
  db: Db;
  storageDir: string;
  /** Runs against the written, not yet committed rows and the temporary receipts folder; throw to abort the import. */
  /** `throw` (default): one staff ID under two names stops the import. `latest`: use the name on the highest order, for restoring a backup taken after an account was renamed. */
  nameConflict?: 'throw' | 'latest';
  beforeCommit?: (db: Tx, receiptsDir: string) => void | Promise<void>;
}

export interface ImportReport {
  generatedAt: string;
  counts: Record<string, number>;
  staff: RebuiltStaff[];
  menuItemsWithLostPhotos: { id: number; name: string; image: string }[];
  pendingOrders: { id: number; tableNo: string; createdAt: string }[];
  receiptFilesCopied: number;
  extraReceiptFiles: string[];
}

const CHUNK = 400;

async function insertChunked<T>(rows: T[], insert: (chunk: T[]) => unknown): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
}

/** The tables the import fills. All must be empty. */
const IMPORTED_TABLES = ['staff', 'menu_categories', 'menu_items', 'orders', 'order_items', 'kds_log', 'payment_receipts', 'requests', 'settings'] as const;

/** The rows carry the legacy ids, so the next id of each table has to be moved past them. */
const TABLES_WITH_IDS = ['staff', 'menu_categories', 'menu_items', 'orders', 'order_items', 'kds_log', 'payment_receipts', 'requests'] as const;

export async function runImport(opts: ImportOptions): Promise<ImportReport> {
  const { snapshot, receiptsDir, db, storageDir } = opts;
  const t = snapshot.tables;
  const receiptsOut = path.join(storageDir, 'receipts');

  if (existsSync(receiptsOut)) throw new Error(`Refusing to overwrite existing folder ${receiptsOut}`);
  if (!existsSync(receiptsDir)) throw new Error(`Receipts folder not found: ${receiptsDir}`);

  // Receipt files must match payment_receipts.image_path exactly.
  const onDisk = new Set(readdirSync(receiptsDir).filter((f) => !f.startsWith('.')));
  const expected = new Set(t.payment_receipts.map((r) => r.image_path));
  const missing = [...expected].filter((f) => !onDisk.has(f));
  if (missing.length) throw new Error(`${missing.length} receipt files are missing, e.g. ${missing.slice(0, 3).join(', ')}`);
  const extraReceiptFiles = [...onDisk].filter((f) => !expected.has(f)).sort();

  const staffRows = rebuildStaff(collectSightings(snapshot), undefined, opts.nameConflict);
  const menuItemsWithLostPhotos = t.menu_items
    .filter((m) => m.image !== null)
    .map((m) => ({ id: m.id, name: m.name, image: m.image! }));
  const pendingOrders = t.orders
    .filter((o) => o.status === 'pending')
    .map((o) => ({ id: o.id, tableNo: o.table_no, createdAt: addisToUtc(o.created_at) }));

  const tmpReceipts = `${receiptsOut}.tmp-${process.pid}`;
  rmSync(tmpReceipts, { recursive: true, force: true });

  await migrateDb(db);
  let receiptsInPlace = false;
  try {
    await writeTransaction(db, async (tx) => {
      for (const table of IMPORTED_TABLES) {
        const rows = await tx.execute(sql`SELECT 1 FROM ${sql.identifier(table)} LIMIT 1`);
        if (rows.length) throw new Error(`Refusing to overwrite existing database: the table ${table} already holds data`);
      }

      await insertChunked(staffRows, (c) =>
        tx.insert(s.staff).values(c.map((r) => ({ id: r.id, name: r.name, role: r.role, active: false, pinHash: null }))),
      );

      await insertChunked(orderCategories(t.menu_items.map((m) => m.category)), (c) => tx.insert(s.menuCategories).values(c)); // a backup with no menu is valid

      await insertChunked(t.menu_items, (c) =>
        tx
          .insert(s.menuItems)
          .values(
            c.map((m) => ({
              id: m.id,
              name: m.name,
              priceCents: decimalToCents(m.price),
              category: m.category,
              description: m.description,
              inStock: flag(m.in_stock),
              sortOrder: m.sort_order,
              showPublic: flag(m.show_public),
              image: null, // the uploads/menu folder was not in the export (photos lost)
              kdsEnabled: flag(m.kds_enabled),
              kdsColor: m.kds_color,
              kdsTakeaway: flag(m.kds_takeaway),
              createdAt: addisToUtc(m.created_at),
            })),
          ),
      );

      await insertChunked(t.orders, (c) =>
        tx
          .insert(s.orders)
          .values(
            c.map((o) => ({
              id: o.id,
              tableNo: o.table_no,
              status: o.status,
              source: o.source,
              paymentMethods: o.payment_methods,
              paymentMethod1: o.payment_method_1,
              paymentAmount1Cents: decimalToCentsOrNull(o.payment_amount_1),
              paymentMethod2: o.payment_method_2,
              paymentAmount2Cents: decimalToCentsOrNull(o.payment_amount_2),
              tipCents: decimalToCents(o.tip),
              tipNote: o.tip_note,
              tipWaiter: o.tip_waiter,
              itemsTotalCents: decimalToCents(o.items_total),
              grandTotalCents: decimalToCents(o.grand_total),
              createdAt: addisToUtc(o.created_at),
              completedAt: addisToUtcOrNull(o.completed_at),
              completedById: o.completed_by_id,
              completedByName: o.completed_by_name,
              cancelledAt: null, // never recorded by the legacy system
              cancelledById: o.cancelled_by_id,
              waiterId: o.waiter_id,
              waiterName: o.waiter_name,
              receiptSentAt: addisToUtcOrNull(o.receipt_sent_at),
              receiptSentBy: o.receipt_sent_by,
              receiptsPurged: flag(o.receipts_purged),
              ownerAdded: flag(o.owner_added),
            })),
          ),
      );

      await insertChunked(t.order_items, (c) =>
        tx
          .insert(s.orderItems)
          .values(
            c.map((i) => ({
              id: i.id,
              orderId: i.order_id,
              menuItemId: i.menu_item_id,
              itemName: i.item_name,
              priceCents: decimalToCents(i.price),
              quantity: i.quantity,
              kdsStatus: i.kds_status,
              kdsSentAt: addisToUtc(i.kds_sent_at),
              kdsReadyAt: addisToUtcOrNull(i.kds_ready_at),
              kdsReadyBy: i.kds_ready_by,
            })),
          ),
      );

      await insertChunked(t.kds_log, (c) =>
        tx
          .insert(s.kdsLog)
          .values(
            c.map((k) => ({
              id: k.id,
              orderId: k.order_id,
              orderItemId: k.order_item_id,
              menuItemId: k.menu_item_id,
              tableNo: k.table_no,
              itemName: k.item_name,
              quantity: k.quantity,
              sentAt: addisToUtc(k.sent_at),
              readyAt: addisToUtc(k.ready_at),
              prepSeconds: k.prep_seconds,
              readyBy: k.ready_by,
            })),
          ),
      );

      await insertChunked(t.payment_receipts, (c) =>
        tx
          .insert(s.paymentReceipts)
          .values(
            c.map((r) => ({
              id: r.id,
              orderId: r.order_id,
              method: r.method,
              imagePath: r.image_path,
              expectedAmountCents: decimalToCents(r.expected_amount),
              capturedById: r.captured_by_id,
              capturedByName: r.captured_by_name,
              createdAt: addisToUtc(r.created_at),
              capturedAt: addisToUtc(r.captured_at),
              confirmed: flag(r.confirmed),
              confirmedAt: addisToUtcOrNull(r.confirmed_at),
              ocrStatus: r.ocr_status,
              ocrEdited: flag(r.ocr_edited),
              ocrUncertain: flag(r.ocr_uncertain),
              amountCents: decimalToCentsOrNull(r.amount),
              payerName: r.payer_name,
              receiverName: r.receiver_name,
              referenceNo: r.reference_no,
              detectedBank: r.detected_bank,
              receiptTime: addisToUtcOrNull(r.receipt_time),
              receiptTimeOcr: addisToUtcOrNull(r.receipt_time_ocr),
              timeStatus: r.time_status,
              timeDiffSec: r.time_diff_sec,
              timeEdited: flag(r.time_edited),
              timeOverride: flag(r.time_override),
              orderDeleted: flag(r.order_deleted),
              keptTableNo: r.kept_table_no,
              keptWaiterName: r.kept_waiter_name,
              keptCompletedByName: r.kept_completed_by_name,
              keptCompletedAt: addisToUtcOrNull(r.kept_completed_at),
              keptGrandTotalCents: decimalToCentsOrNull(r.kept_grand_total),
            })),
          ),
      );

      await insertChunked(t.requests, (c) =>
        tx
          .insert(s.requests)
          .values(c.map((r) => ({ id: r.id, type: r.type, tableNo: r.table_no, createdAt: addisToUtc(r.created_at), clearedAt: addisToUtcOrNull(r.cleared_at) }))),
      );

      const legacyKeys = new Set(t.settings.map((x) => x.setting_key));
      const settingRows = [
        ...t.settings.map((x) => ({ key: x.setting_key, value: x.setting_value })),
        ...Object.entries(DEFAULT_SETTINGS)
          .filter(([k]) => !legacyKeys.has(k))
          .map(([key, value]) => ({ key, value: encodeSetting(value) })),
      ];
      await tx.insert(s.settings).values(settingRows);

      for (const table of TABLES_WITH_IDS) {
        await tx.execute(sql`SELECT setval(pg_get_serial_sequence(${table}, 'id'), max(id)) FROM ${sql.identifier(table)} HAVING max(id) IS NOT NULL`);
      }

      mkdirSync(tmpReceipts, { recursive: true });
      for (const file of expected) copyFileSync(path.join(receiptsDir, file), path.join(tmpReceipts, file));

      // Last chance to reject the import before anything is put in place.
      await opts.beforeCommit?.(tx, tmpReceipts);

      mkdirSync(path.dirname(receiptsOut), { recursive: true });
      renameSync(tmpReceipts, receiptsOut);
      receiptsInPlace = true;
    });
  } catch (err) {
    rmSync(tmpReceipts, { recursive: true, force: true });
    if (receiptsInPlace) rmSync(receiptsOut, { recursive: true, force: true }); // the commit itself failed
    throw err;
  }

  return {
    generatedAt: snapshot.generated_at,
    counts: {
      staff: staffRows.length,
      menu_items: t.menu_items.length,
      orders: t.orders.length,
      order_items: t.order_items.length,
      kds_log: t.kds_log.length,
      requests: t.requests.length,
      payment_receipts: t.payment_receipts.length,
      settings_legacy: t.settings.length,
    },
    staff: staffRows,
    menuItemsWithLostPhotos,
    pendingOrders,
    receiptFilesCopied: expected.size,
    extraReceiptFiles,
  };
}
