import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runImport } from '../../src/server/import/run-import';
import { legacySnapshot, type LegacySnapshot } from '../../src/server/import/snapshot';
import { verifyImport } from '../../src/server/import/verify';

/** A tiny snapshot with the same shape as the real export. */
function fixtureSnapshot(): LegacySnapshot {
  const order = (id: number, extra: Partial<LegacySnapshot['tables']['orders'][number]> = {}) => ({
    id,
    table_no: '5',
    status: 'completed' as const,
    source: 'manual',
    payment_methods: 'Cash',
    payment_method_1: 'Cash',
    payment_amount_1: '410.00',
    payment_method_2: null,
    payment_amount_2: null,
    tip: '20.00',
    tip_note: '20',
    items_total: '390.00',
    grand_total: '410.00',
    created_at: '2026-12-17 23:30:00',
    completed_at: '2026-12-18 00:15:00', // after midnight in Addis, still the 17th in UTC
    tip_waiter: 'Netsi',
    completed_by_id: 4,
    cancelled_by_id: null,
    completed_by_name: 'Elias',
    waiter_id: 12,
    waiter_name: 'Netsi',
    receipts_purged: 0 as const,
    receipt_sent_at: null,
    receipt_sent_by: null,
    owner_added: 0 as const,
    ...extra,
  });
  return legacySnapshot.parse({
    generated_at: '2026-12-18T11:00:32+03:00',
    tables: {
      orders: [
        order(1),
        order(2, {
          payment_methods: 'CBE + Cash',
          payment_method_1: 'CBE',
          payment_amount_1: '300.00',
          payment_method_2: 'Cash',
          payment_amount_2: '110.00',
        }),
        order(3, {
          status: 'pending',
          payment_methods: null,
          payment_method_1: null,
          payment_amount_1: null,
          completed_at: null,
          completed_by_id: null,
          completed_by_name: null,
          tip: '0.00',
          tip_note: null,
          tip_waiter: null,
          grand_total: '390.00',
        }),
      ],
      order_items: [1, 2, 3].map((orderId) => ({
        id: orderId,
        order_id: orderId,
        menu_item_id: 20,
        item_name: 'CHICKEN CHAOFAN',
        price: '390.00',
        quantity: 1,
        kds_status: 'ready',
        kds_ready_at: '2026-12-17 23:50:00',
        kds_ready_by: 'Kitchen',
        kds_sent_at: '2026-12-17 23:30:00',
      })),
      menu_items: [
        {
          id: 20,
          name: 'CHICKEN CHAOFAN',
          price: '390.00',
          category: 'Chaofan',
          description: '',
          in_stock: 1,
          sort_order: 0,
          created_at: '2026-09-08 21:35:06',
          show_public: 1,
          image: 'uploads/menu/item_abc.png',
          kds_color: '#0056d6',
          kds_enabled: 1,
          kds_takeaway: 0,
        },
      ],
      requests: [],
      settings: [
        { setting_key: 'no_receipt_names', setting_value: 'Beu, Lomi' },
        { setting_key: 'session_limit_seconds', setting_value: '300' },
      ],
      kds_log: [
        {
          id: 1,
          order_id: 999, // points at a deleted order, as in the real data
          order_item_id: 999,
          menu_item_id: 20,
          table_no: '5',
          item_name: 'CHICKEN CHAOFAN',
          quantity: 1,
          sent_at: '2026-12-17 23:30:00',
          ready_at: '2026-12-17 23:50:00',
          prep_seconds: 1200,
          ready_by: 'Kitchen',
        },
      ],
      payment_receipts: [
        {
          id: 1,
          order_id: 2,
          method: 'CBE',
          image_path: 'rc_20261218_001500_abc123.jpg',
          amount: null,
          payer_name: null,
          receiver_name: null,
          reference_no: null,
          detected_bank: null,
          expected_amount: '300.00',
          ocr_status: 'off',
          ocr_edited: 0,
          confirmed: 1,
          captured_by_id: 12,
          captured_by_name: 'Netsi',
          created_at: '2026-12-18 00:10:00',
          confirmed_at: '2026-12-18 00:10:00',
          ocr_uncertain: 0,
          receipt_time: null,
          receipt_time_ocr: null,
          captured_at: '2026-12-18 00:10:00',
          time_status: null,
          time_diff_sec: null,
          time_edited: 0,
          time_override: 0,
          order_deleted: 0,
          kept_table_no: null,
          kept_waiter_name: null,
          kept_completed_by_name: null,
          kept_completed_at: null,
          kept_grand_total: null,
        },
      ],
    },
  });
}

let dir: string;
let receiptsDir: string;
let outFile: string;
let storageDir: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'origin-import-'));
  receiptsDir = path.join(dir, 'in-receipts');
  mkdirSync(receiptsDir);
  writeFileSync(path.join(receiptsDir, 'rc_20261218_001500_abc123.jpg'), 'jpeg');
  writeFileSync(path.join(receiptsDir, '.htaccess'), 'Require all denied');
  outFile = path.join(dir, 'data', 'origin.db');
  storageDir = path.join(dir, 'storage');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('runImport', () => {
  it('imports, converts values, and passes every verification check', () => {
    const snapshot = fixtureSnapshot();
    const report = runImport({ snapshot, receiptsDir, outFile, storageDir });

    expect(report.staff.map((s) => [s.id, s.name, s.role])).toEqual([
      [4, 'Elias', 'cashier'],
      [12, 'Netsi', 'waitress'],
      [13, 'Kitchen', 'kitchen'],
    ]);
    expect(report.pendingOrders.map((o) => o.id)).toEqual([3]);
    expect(report.menuItemsWithLostPhotos.map((m) => m.id)).toEqual([20]);

    const db = new Database(outFile, { readonly: true });
    const o2 = db.prepare('SELECT * FROM orders WHERE id = 2').get() as Record<string, unknown>;
    expect(o2).toMatchObject({
      grand_total_cents: 41000,
      payment_amount_1_cents: 30000,
      payment_amount_2_cents: 11000,
      created_at: '2026-12-17T20:30:00.000Z',
      completed_at: '2026-12-17T21:15:00.000Z',
    });
    expect(db.prepare('SELECT image FROM menu_items WHERE id = 20').get()).toEqual({ image: null });
    const staffRow = db.prepare('SELECT active, pin_hash FROM staff WHERE id = 4').get();
    expect(staffRow).toEqual({ active: 0, pin_hash: null });
    expect(db.prepare("SELECT setting_value AS v FROM settings WHERE setting_key = 'reject_window_seconds'").get()).toEqual({ v: '300' });
    db.close();

    expect(readdirSync(path.join(storageDir, 'receipts'))).toEqual(['rc_20261218_001500_abc123.jpg']);

    const verified = verifyImport(snapshot, { $client: new Database(outFile, { readonly: true }) } as never, path.join(storageDir, 'receipts'));
    expect(verified.checks.filter((c) => !c.ok)).toEqual([]);
    // The order completed at 00:15 on the 18th (Addis) is reported on the 18th, not the UTC 17th.
    expect(Object.keys(verified.dailyTotals)).toEqual(['2026-12-18']);
    expect(verified.dailyTotals['2026-12-18']).toMatchObject({ orders: 2, grandTotalCents: 82000, byMethodCents: { Cash: 52000, CBE: 30000 } });
    expect(verified.anomalies).toMatchObject({ kds_log_rows_for_deleted_orders: 1 });
  });

  it('refuses to overwrite an existing database', () => {
    runImport({ snapshot: fixtureSnapshot(), receiptsDir, outFile, storageDir });
    expect(() =>
      runImport({ snapshot: fixtureSnapshot(), receiptsDir, outFile, storageDir: path.join(dir, 'other') }),
    ).toThrow(/Refusing to overwrite/);
  });

  it('writes nothing when verification rejects the import', () => {
    expect(() =>
      runImport({
        snapshot: fixtureSnapshot(),
        receiptsDir,
        outFile,
        storageDir,
        beforeCommit: () => {
          throw new Error('verification failed');
        },
      }),
    ).toThrow('verification failed');
    expect(existsSync(outFile)).toBe(false);
    expect(existsSync(path.join(storageDir, 'receipts'))).toBe(false);
    expect(readdirSync(path.dirname(outFile))).toEqual([]);
  });

  it('fails before writing when a receipt photo is missing', () => {
    rmSync(path.join(receiptsDir, 'rc_20261218_001500_abc123.jpg'));
    expect(() => runImport({ snapshot: fixtureSnapshot(), receiptsDir, outFile, storageDir })).toThrow(/missing/);
    expect(existsSync(outFile)).toBe(false);
  });

  it('rejects a snapshot with an unknown column', () => {
    const raw = JSON.parse(JSON.stringify(fixtureSnapshot()));
    raw.tables.orders[0].surprise = 1;
    expect(() => legacySnapshot.parse(raw)).toThrow();
  });
});
