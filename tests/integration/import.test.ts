import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runImport } from '../../src/server/import/run-import';
import { legacySnapshot, type LegacySnapshot } from '../../src/server/import/snapshot';
import { verifyImport } from '../../src/server/import/verify';
import { createTestSchema, query, rowCount, type TestSchema } from '../helpers/database';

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
let schema: TestSchema;
let storageDir: string;

beforeEach(async () => {
  schema = await createTestSchema({ migrate: false }); // the importer migrates a new database itself
  dir = mkdtempSync(path.join(tmpdir(), 'origin-import-'));
  receiptsDir = path.join(dir, 'in-receipts');
  mkdirSync(receiptsDir);
  writeFileSync(path.join(receiptsDir, 'rc_20261218_001500_abc123.jpg'), 'jpeg');
  writeFileSync(path.join(receiptsDir, '.htaccess'), 'Require all denied');
  storageDir = path.join(dir, 'storage');
});

afterEach(async () => {
  await schema.drop();
  rmSync(dir, { recursive: true, force: true });
});

describe('runImport', () => {
  const run = (extra: Partial<Parameters<typeof runImport>[0]> = {}) => runImport({ snapshot: fixtureSnapshot(), receiptsDir, db: schema.db, storageDir, ...extra });
  const one = async (statement: string) => (await query(schema.db, statement))[0];
  const storageEntries = () => (existsSync(storageDir) ? readdirSync(storageDir) : []);

  it('imports, converts values, and passes every verification check', async () => {
    const snapshot = fixtureSnapshot();
    const report = await run({ snapshot });

    expect(report.staff.map((s) => [s.id, s.name, s.role])).toEqual([
      [4, 'Elias', 'cashier'],
      [12, 'Netsi', 'waitress'],
      [13, 'Kitchen', 'kitchen'],
    ]);
    expect(report.pendingOrders.map((o) => o.id)).toEqual([3]);
    expect(report.menuItemsWithLostPhotos.map((m) => m.id)).toEqual([20]);

    expect(await one('SELECT * FROM orders WHERE id = 2')).toMatchObject({
      grand_total_cents: 41000,
      payment_amount_1_cents: 30000,
      payment_amount_2_cents: 11000,
      created_at: '2026-12-17T20:30:00.000Z',
      completed_at: '2026-12-17T21:15:00.000Z',
    });
    expect(await one('SELECT image FROM menu_items WHERE id = 20')).toEqual({ image: null });
    expect(await one('SELECT active, pin_hash FROM staff WHERE id = 4')).toEqual({ active: false, pin_hash: null });
    expect(await one("SELECT setting_value AS v FROM settings WHERE setting_key = 'reject_window_seconds'")).toEqual({ v: '300' });

    expect(readdirSync(path.join(storageDir, 'receipts'))).toEqual(['rc_20261218_001500_abc123.jpg']);

    const verified = await verifyImport(snapshot, schema.db, path.join(storageDir, 'receipts'));
    expect(verified.checks.filter((c) => !c.ok)).toEqual([]);
    // The order completed at 00:15 on the 18th (Addis) is reported on the 18th, not the UTC 17th.
    expect(Object.keys(verified.dailyTotals)).toEqual(['2026-12-18']);
    expect(verified.dailyTotals['2026-12-18']).toMatchObject({ orders: 2, grandTotalCents: 82000, byMethodCents: { Cash: 52000, CBE: 30000 } });
    expect(verified.anomalies).toMatchObject({ kds_log_rows_for_deleted_orders: 1 });
  });

  it('gives new rows ids after the imported ones', async () => {
    await run();
    const [order] = await query(schema.db, "INSERT INTO orders (table_no, status, items_total_cents, grand_total_cents) VALUES ('9', 'pending', 0, 0) RETURNING id");
    const [member] = await query(schema.db, "INSERT INTO staff (name, role) VALUES ('New', 'cashier') RETURNING id");
    expect([order, member]).toEqual([{ id: 4 }, { id: 14 }]);
  });

  it('refuses to overwrite an existing database', async () => {
    await run();
    await expect(run({ storageDir: path.join(dir, 'other') })).rejects.toThrow(/Refusing to overwrite/);
    expect(await rowCount(schema.db, 'orders')).toBe(3);
  });

  it('writes nothing when verification rejects the import', async () => {
    await expect(
      run({
        beforeCommit: () => {
          throw new Error('verification failed');
        },
      }),
    ).rejects.toThrow('verification failed');
    for (const table of ['staff', 'menu_categories', 'menu_items', 'orders', 'order_items', 'kds_log', 'payment_receipts', 'requests', 'settings']) {
      expect(await rowCount(schema.db, table), table).toBe(0);
    }
    expect(storageEntries()).toEqual([]); // neither the receipts folder nor its temporary copy
  });

  it('fails before writing when a receipt photo is missing', async () => {
    rmSync(path.join(receiptsDir, 'rc_20261218_001500_abc123.jpg'));
    await expect(run()).rejects.toThrow(/missing/);
    expect(await rowCount(schema.db, 'orders')).toBe(0);
    expect(storageEntries()).toEqual([]);
  });

  it('rejects a snapshot with an unknown column', () => {
    const raw = JSON.parse(JSON.stringify(fixtureSnapshot()));
    raw.tables.orders[0].surprise = 1;
    expect(() => legacySnapshot.parse(raw)).toThrow();
  });
});
