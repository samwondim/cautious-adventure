/** A small snapshot in the legacy format, with the awkward rows the backup format has to carry (split payment, cancelled order, nulls, Unicode, a slash). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Db } from '../../src/db/client';
import { createTestSchema } from './database';
import type { AppContext } from '../../src/server/context';
import { configFromEnv } from '../../src/server/context';
import { runImport } from '../../src/server/import/run-import';
import { legacySnapshot, type LegacySnapshot } from '../../src/server/import/snapshot';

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

export const RECEIPT_FILE = 'rc_20261218_001500_abc123.jpg';

export function fixtureSnapshot(): LegacySnapshot {
  return legacySnapshot.parse({
    generated_at: '2026-12-18T11:00:32+03:00',
    tables: {
      orders: [
        order(1),
        order(2, {
          payment_methods: 'CBE: 300 Br + Cash: 110 Br',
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
        order(4, {
          status: 'cancelled',
          table_no: 'Café ጤና/2',
          payment_methods: null,
          payment_method_1: null,
          payment_amount_1: null,
          completed_at: null,
          completed_by_id: null,
          completed_by_name: null,
          waiter_id: null,
          waiter_name: null,
          tip: '0.00',
          tip_note: null,
          tip_waiter: null,
          grand_total: '390.00',
        }),
      ],
      order_items: [1, 2, 3, 4].map((orderId) => ({
        id: orderId,
        order_id: orderId,
        menu_item_id: orderId === 4 ? null : 20,
        item_name: orderId === 4 ? 'Chef’s “special” ሻይ' : 'CHICKEN CHAOFAN',
        price: '390.00',
        quantity: 1,
        kds_status: orderId === 4 ? ('none' as const) : ('ready' as const),
        kds_ready_at: orderId === 4 ? null : '2026-12-17 23:50:00',
        kds_ready_by: orderId === 4 ? null : 'Kitchen',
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
          image: null,
          kds_color: '#0056d6',
          kds_enabled: 1,
          kds_takeaway: 0,
        },
      ],
      requests: [{ id: 1, type: 'The Bill', table_no: '7', created_at: '2026-12-17 22:00:00', cleared_at: null }],
      settings: [
        { setting_key: 'master_reset_pin_hash', setting_value: '$2y$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ0123' },
        { setting_key: 'no_receipt_names', setting_value: 'Beu, Lomi' },
        { setting_key: 'scan_key', setting_value: 'scan-key-secret-value' },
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
          prep_seconds: null,
          ready_by: 'Kitchen',
        },
      ],
      payment_receipts: [
        {
          id: 1,
          order_id: 2,
          method: 'CBE',
          image_path: RECEIPT_FILE,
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

export interface ImportedFixture {
  dir: string;
  receiptsDir: string;
  app: AppContext & { db: Db };
  snapshot: LegacySnapshot;
  /** Drop the schema and the temporary folder. */
  cleanup(): Promise<void>;
}

/** Import `snapshot` (default: the fixture) into a schema of its own and return a context for it. */
export async function importFixture(snapshot: LegacySnapshot = fixtureSnapshot(), now = new Date('2026-12-21T08:00:00.000Z')): Promise<ImportedFixture> {
  const dir = mkdtempSync(path.join(tmpdir(), 'origin-backup-'));
  const receiptsDir = path.join(dir, 'in-receipts');
  mkdirSync(receiptsDir);
  for (const r of snapshot.tables.payment_receipts) writeFileSync(path.join(receiptsDir, r.image_path), 'jpeg');
  const storageDir = path.join(dir, 'storage');
  const { db, drop } = await createTestSchema();
  await runImport({ snapshot, receiptsDir, db, storageDir });
  return {
    dir,
    receiptsDir,
    snapshot,
    app: { db, now: () => new Date(now), config: { ...configFromEnv({}), storageDir } },
    async cleanup() {
      await drop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
