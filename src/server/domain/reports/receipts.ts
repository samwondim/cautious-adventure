/**
 * The receipts report (PORT_PLAN.md 18.1 and 18.4): the payment receipt photos of completed orders, and the bank
 * payments that have no photo.
 *
 *  - A receipt belongs to the Addis day its order was completed.
 *  - A "bank" is a payment method configured with `needs_receipt`. "Total by bank" sums the amounts paid with those
 *    methods on completed orders in the range, from the payment split, with or without a photo.
 *  - "No photo": a bank payment of a completed order that has no receipt row for that method, unless the order's table
 *    is on the no-receipt list (delivery companies), by the same rule the cashier screen uses (`orderNeedsReceipt`).
 *  - Photos were first taken on the day the first receipt exists; a bank payment from before that cannot lack a photo
 *    that nobody could take yet, so earlier payments are not listed (and the report says so).
 *  - Receipt photos are kept forever (PORT_PLAN.md 18.7), so there is no "photos delete themselves" notice.
 */
import { sql } from 'drizzle-orm';
import { readTransaction } from '../../../db/client';
import type { StaffRole } from '../../../db/schema';
import type { AppContext } from '../../context';
import { DomainError } from '../errors';
import type { Executor } from '../tx';
import { loadReceiptRules, orderNeedsReceipt } from '../receipt-rules';
import { paymentMethods } from '../settings';
import type { DayRange } from './range';

export const RECEIPT_ROLES: readonly StaffRole[] = ['admin'];
export const RECEIPTS_PAGE_SIZE = 50;

export interface ReceiptRow {
  id: number;
  completedAt: string | null;
  table: string;
  bank: string;
  amountCents: number;
  waitress: string | null;
  completedBy: string | null;
  takenBy: string;
  takenAt: string;
}

export interface MissingRow {
  orderId: number;
  completedAt: string;
  table: string;
  method: string;
  amountCents: number;
  completedBy: string | null;
}

export interface ReceiptsReport {
  range: DayRange;
  cards: { receipts: number; totalByBankCents: number; byBank: { method: string; cents: number }[]; noPhoto: number };
  /** The bank filter's choices: the configured banks, then any other method a receipt was taken for. */
  banks: string[];
  list: { bank: string; q: string; page: number; pageCount: number; first: number; last: number; total: number; rows: ReceiptRow[] };
  missing: MissingRow[];
  /** When the first receipt photo was taken (the completion time of its order), or null when there is none. */
  photosSince: string | null;
}

interface Viewer {
  id: number;
  role: StaffRole;
}

const likePattern = (q: string): string => `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function receiptsReport(app: AppContext, viewer: Viewer, range: DayRange, opts: { bank?: string; q?: string; page?: number } = {}): Promise<ReceiptsReport> {
  if (!RECEIPT_ROLES.includes(viewer.role)) throw new DomainError('not_allowed');
  return readTransaction(app.db, (db) => buildReceiptsReport(db, range, opts));
}

async function buildReceiptsReport(db: Executor, range: DayRange, opts: { bank?: string; q?: string; page?: number }): Promise<ReceiptsReport> {
  const bankNames = (await paymentMethods(db)).filter((m) => m.needsReceipt).map((m) => m.name);

  // A receipt's day is its order's completion day (the copy kept on the receipt if the order itself was deleted).
  const day = sql`coalesce(o.completed_at, r.kept_completed_at)`;
  const base = sql`FROM payment_receipts r LEFT JOIN orders o ON o.id = r.order_id
                 WHERE ${day} >= ${range.from} AND ${day} < ${range.until} AND (o.status = 'completed' OR o.id IS NULL OR r.order_deleted)`;

  const [counted] = await db.execute<{ n: number }>(sql`SELECT count(*) AS n ${base}`);
  const receiptMethods = (await db.execute<{ m: string }>(sql`SELECT DISTINCT r.method AS m ${base} ORDER BY r.method`)).map((r) => r.m);
  const banks = [...bankNames, ...receiptMethods.filter((m) => !bankNames.includes(m))];

  // Total by bank, from the payment split of completed orders.
  const bankList = sql.join(bankNames.map((n) => sql`${n}`), sql`, `);
  const completedInRange = sql`status = 'completed' AND completed_at >= ${range.from} AND completed_at < ${range.until}`;
  const byBank = bankNames.length
    ? [
        ...(await db.execute<{ method: string; cents: number }>(sql`
          SELECT method, sum(cents) AS cents FROM (
            SELECT payment_method_1 AS method, payment_amount_1_cents AS cents FROM orders WHERE ${completedInRange} AND payment_method_1 IN (${bankList})
            UNION ALL
            SELECT payment_method_2, payment_amount_2_cents FROM orders WHERE ${completedInRange} AND payment_method_2 IN (${bankList})
          ) AS paid GROUP BY method ORDER BY cents DESC NULLS LAST, method`)),
      ]
    : [];

  // Bank payments with no photo, from the day photos were first taken.
  const [first] = await db.execute<{ t: string | null }>(
    sql`SELECT min(coalesce(o.completed_at, r.kept_completed_at)) AS t FROM payment_receipts r LEFT JOIN orders o ON o.id = r.order_id`,
  );
  const photosSince = first!.t;
  const rules = await loadReceiptRules(db);
  const missing: MissingRow[] = [];
  if (bankNames.length) {
    const candidates = await db.execute<{
      id: number;
      table_no: string;
      completed_at: string;
      completed_by_name: string | null;
      m1: string | null;
      a1: number | null;
      m2: string | null;
      a2: number | null;
      photo_methods: string | null;
    }>(sql`
      SELECT o.id, o.table_no, o.completed_at, o.completed_by_name, o.payment_method_1 AS m1, o.payment_amount_1_cents AS a1, o.payment_method_2 AS m2, o.payment_amount_2_cents AS a2,
             (SELECT string_agg(r.method, chr(31)) FROM payment_receipts r WHERE r.order_id = o.id) AS photo_methods
        FROM orders o
       WHERE o.status = 'completed' AND o.completed_at >= ${range.from} AND o.completed_at < ${range.until} AND o.completed_at >= ${photosSince ?? range.from}
             AND (o.payment_method_1 IN (${bankList}) OR o.payment_method_2 IN (${bankList}))
       ORDER BY o.completed_at DESC, o.id DESC`);
    for (const o of candidates) {
      if (!orderNeedsReceipt(o.table_no, rules)) continue;
      const photos = new Set((o.photo_methods ?? '').split('\u001f'));
      for (const [method, amount] of [[o.m1, o.a1], [o.m2, o.a2]] as const) {
        if (method !== null && bankNames.includes(method) && !photos.has(method)) {
          missing.push({ orderId: o.id, completedAt: o.completed_at, table: o.table_no, method, amountCents: amount ?? 0, completedBy: o.completed_by_name });
        }
      }
    }
  }

  const bank = opts.bank ?? '';
  const q = (opts.q ?? '').trim().slice(0, 100);
  const pattern = likePattern(q);
  const filter = sql`${bank ? sql`AND r.method = ${bank}` : sql``} ${
    q
      ? sql`AND (lower(coalesce(o.table_no, r.kept_table_no, '')) LIKE ${pattern} ESCAPE '\\' OR lower(coalesce(o.waiter_name, r.kept_waiter_name, '')) LIKE ${pattern} ESCAPE '\\' OR lower(coalesce(o.completed_by_name, r.kept_completed_by_name, '')) LIKE ${pattern} ESCAPE '\\')`
      : sql``
  }`;
  const [matching] = await db.execute<{ n: number }>(sql`SELECT count(*) AS n ${base} ${filter}`);
  const total = matching!.n;
  const pageCount = Math.max(1, Math.ceil(total / RECEIPTS_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(opts.page ?? 1) || 1), pageCount);
  const rows = (
    await db.execute<{
      id: number;
      method: string;
      cents: number;
      taken_by: string;
      taken_at: string;
      completed_at: string | null;
      table_no: string;
      waitress: string | null;
      completed_by: string | null;
    }>(sql`
      SELECT r.id, r.method, r.expected_amount_cents AS cents, r.captured_by_name AS taken_by, r.captured_at AS taken_at, ${day} AS completed_at,
             coalesce(o.table_no, r.kept_table_no, '') AS table_no, coalesce(o.waiter_name, r.kept_waiter_name) AS waitress, coalesce(o.completed_by_name, r.kept_completed_by_name) AS completed_by
        ${base} ${filter} ORDER BY ${day} DESC, r.id DESC LIMIT ${RECEIPTS_PAGE_SIZE} OFFSET ${(page - 1) * RECEIPTS_PAGE_SIZE}`)
  ).map((r) => ({ id: r.id, completedAt: r.completed_at, table: r.table_no, bank: r.method, amountCents: r.cents, waitress: r.waitress, completedBy: r.completed_by, takenBy: r.taken_by, takenAt: r.taken_at }));

  return {
    range,
    cards: { receipts: counted!.n, totalByBankCents: byBank.reduce((a, b) => a + b.cents, 0), byBank: byBank.map((b) => ({ method: b.method, cents: b.cents })), noPhoto: missing.length },
    banks,
    list: { bank, q, page, pageCount, first: total === 0 ? 0 : (page - 1) * RECEIPTS_PAGE_SIZE + 1, last: (page - 1) * RECEIPTS_PAGE_SIZE + rows.length, total, rows },
    missing,
    photosSince,
  };
}
