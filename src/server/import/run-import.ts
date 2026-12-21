/**
 * Snapshot -> SQLite import (PORT_PLAN.md section 5.1).
 *
 * Never touches an existing database or storage folder: it builds into
 * temporary paths and renames them into place only when everything succeeded.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { migrateDb, openDb, type Db } from '../../db/client';
import * as s from '../../db/schema';
import { addisToUtc, addisToUtcOrNull, decimalToCents, decimalToCentsOrNull, flag } from './convert';
import { DEFAULT_SETTINGS, encodeSetting, orderCategories } from './defaults';
import type { LegacySnapshot } from './snapshot';
import { collectSightings, rebuildStaff, type RebuiltStaff } from './staff';

export interface ImportOptions {
  snapshot: LegacySnapshot;
  receiptsDir: string;
  outFile: string;
  storageDir: string;
  /** Runs against the finished temporary database and receipts folder; throw to abort the import. */
  /** `throw` (default): one staff ID under two names stops the import. `latest`: use the name on the highest order, for restoring a backup taken after an account was renamed. */
  nameConflict?: 'throw' | 'latest';
  beforeCommit?: (db: Db, receiptsDir: string) => void;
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

function insertChunked<T>(rows: T[], insert: (chunk: T[]) => void): void {
  for (let i = 0; i < rows.length; i += CHUNK) insert(rows.slice(i, i + CHUNK));
}

export function runImport(opts: ImportOptions): ImportReport {
  const { snapshot, receiptsDir, outFile, storageDir } = opts;
  const t = snapshot.tables;
  const receiptsOut = path.join(storageDir, 'receipts');

  if (existsSync(outFile)) throw new Error(`Refusing to overwrite existing database ${outFile}`);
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

  mkdirSync(path.dirname(outFile), { recursive: true });
  const tmpDb = `${outFile}.tmp-${process.pid}`;
  const tmpReceipts = `${receiptsOut}.tmp-${process.pid}`;
  rmSync(tmpDb, { force: true });
  rmSync(tmpReceipts, { recursive: true, force: true });

  let db: Db | undefined;
  try {
    db = openDb(tmpDb);
    migrateDb(db);
    const conn = db;
    conn.transaction((tx) => {
      insertChunked(staffRows, (c) =>
        tx.insert(s.staff).values(c.map((r) => ({ id: r.id, name: r.name, role: r.role, active: false, pinHash: null }))).run(),
      );

      insertChunked(orderCategories(t.menu_items.map((m) => m.category)), (c) => tx.insert(s.menuCategories).values(c).run()); // a backup with no menu is valid

      insertChunked(t.menu_items, (c) =>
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
          )
          .run(),
      );

      insertChunked(t.orders, (c) =>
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
          )
          .run(),
      );

      insertChunked(t.order_items, (c) =>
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
          )
          .run(),
      );

      insertChunked(t.kds_log, (c) =>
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
          )
          .run(),
      );

      insertChunked(t.payment_receipts, (c) =>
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
          )
          .run(),
      );

      insertChunked(t.requests, (c) =>
        tx
          .insert(s.requests)
          .values(c.map((r) => ({ id: r.id, type: r.type, tableNo: r.table_no, createdAt: addisToUtc(r.created_at), clearedAt: addisToUtcOrNull(r.cleared_at) })))
          .run(),
      );

      const legacyKeys = new Set(t.settings.map((x) => x.setting_key));
      const settingRows = [
        ...t.settings.map((x) => ({ key: x.setting_key, value: x.setting_value })),
        ...Object.entries(DEFAULT_SETTINGS)
          .filter(([k]) => !legacyKeys.has(k))
          .map(([key, value]) => ({ key, value: encodeSetting(value) })),
      ];
      tx.insert(s.settings).values(settingRows).run();
    });

    const fkProblems = conn.$client.pragma('foreign_key_check') as unknown[];
    if (fkProblems.length) throw new Error(`Foreign key check failed: ${JSON.stringify(fkProblems.slice(0, 5))}`);
    const integrity = conn.$client.pragma('integrity_check', { simple: true });
    if (integrity !== 'ok') throw new Error(`SQLite integrity check failed: ${String(integrity)}`);

    mkdirSync(tmpReceipts, { recursive: true });
    for (const file of expected) copyFileSync(path.join(receiptsDir, file), path.join(tmpReceipts, file));

    // Last chance to reject the import before anything is put in place.
    opts.beforeCommit?.(conn, tmpReceipts);

    conn.$client.pragma('wal_checkpoint(TRUNCATE)');
    conn.$client.close();
    db = undefined;

    mkdirSync(path.dirname(receiptsOut), { recursive: true });
    renameSync(tmpReceipts, receiptsOut);
    renameSync(tmpDb, outFile);
    for (const suffix of ['-wal', '-shm']) rmSync(`${tmpDb}${suffix}`, { force: true });
  } catch (err) {
    db?.$client.close();
    for (const f of [tmpDb, `${tmpDb}-wal`, `${tmpDb}-shm`]) rmSync(f, { force: true });
    rmSync(tmpReceipts, { recursive: true, force: true });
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
