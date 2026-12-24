/**
 * Import verification (PORT_PLAN.md section 5.2). Compares the database with
 * the snapshot it came from. Every check must pass; anomalies are reported only.
 */
import { existsSync, readdirSync } from 'node:fs';
import { sql, type SQL } from 'drizzle-orm';
import type { Executor } from '../domain/tx';
import { decimalToCents, decimalToCentsOrNull, legacyDay } from './convert';
import type { LegacySnapshot } from './snapshot';

export interface Check {
  name: string;
  ok: boolean;
  expected: unknown;
  actual: unknown;
}

export interface DayTotals {
  orders: number;
  itemsTotalCents: number;
  tipCents: number;
  grandTotalCents: number;
  byMethodCents: Record<string, number>;
}

export interface VerifyResult {
  checks: Check[];
  anomalies: Record<string, number>;
  dailyTotals: Record<string, DayTotals>;
}

const emptyDay = (): DayTotals => ({ orders: 0, itemsTotalCents: 0, tipCents: 0, grandTotalCents: 0, byMethodCents: {} });
const addMethod = (d: DayTotals, method: string | null, cents: number | null) => {
  if (method === null || cents === null) return;
  d.byMethodCents[method] = (d.byMethodCents[method] ?? 0) + cents;
};

/** Completed-order totals per Addis calendar day, straight from the snapshot. */
export function snapshotDailyTotals(snapshot: LegacySnapshot): Record<string, DayTotals> {
  const days: Record<string, DayTotals> = {};
  for (const o of snapshot.tables.orders) {
    if (o.status !== 'completed' || o.completed_at === null) continue;
    const d = (days[legacyDay(o.completed_at)] ??= emptyDay());
    d.orders += 1;
    d.itemsTotalCents += decimalToCents(o.items_total);
    d.tipCents += decimalToCents(o.tip);
    d.grandTotalCents += decimalToCents(o.grand_total);
    addMethod(d, o.payment_method_1, decimalToCentsOrNull(o.payment_amount_1));
    addMethod(d, o.payment_method_2, decimalToCentsOrNull(o.payment_amount_2));
  }
  return days;
}

/** The same totals computed from the database, grouping UTC timestamps back onto Addis days. */
export async function dbDailyTotals(db: Executor): Promise<Record<string, DayTotals>> {
  const rows = await db.execute<{
    day: string;
    items_total_cents: number;
    tip_cents: number;
    grand_total_cents: number;
    payment_method_1: string | null;
    payment_amount_1_cents: number | null;
    payment_method_2: string | null;
    payment_amount_2_cents: number | null;
  }>(sql`
    SELECT to_char((completed_at::timestamptz AT TIME ZONE 'UTC') + interval '3 hours', 'YYYY-MM-DD') AS day,
           items_total_cents, tip_cents, grand_total_cents,
           payment_method_1, payment_amount_1_cents, payment_method_2, payment_amount_2_cents
      FROM orders WHERE status = 'completed' AND completed_at IS NOT NULL`);
  const days: Record<string, DayTotals> = {};
  for (const r of rows) {
    const d = (days[r.day] ??= emptyDay());
    d.orders += 1;
    d.itemsTotalCents += r.items_total_cents;
    d.tipCents += r.tip_cents;
    d.grandTotalCents += r.grand_total_cents;
    addMethod(d, r.payment_method_1, r.payment_amount_1_cents);
    addMethod(d, r.payment_method_2, r.payment_amount_2_cents);
  }
  return days;
}

const sortKeys = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));
const canonical = (o: Record<string, DayTotals>) =>
  JSON.stringify(sortKeys(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { ...v, byMethodCents: sortKeys(v.byMethodCents) }]))));

export async function verifyImport(snapshot: LegacySnapshot, db: Executor, receiptsStorageDir: string): Promise<VerifyResult> {
  const t = snapshot.tables;
  const rowsOf = async <T extends Record<string, unknown>>(query: SQL): Promise<T[]> => [...(await db.execute<T>(query))] as T[];
  const one = async <T extends Record<string, unknown>>(query: SQL): Promise<T> => (await rowsOf<T>(query))[0]!;
  const count = async (table: string) => (await one<{ n: number }>(sql`SELECT count(*) AS n FROM ${sql.identifier(table)}`)).n;
  const checks: Check[] = [];
  const check = (name: string, expected: unknown, actual: unknown) =>
    checks.push({ name, ok: JSON.stringify(expected) === JSON.stringify(actual), expected, actual });

  for (const [table, rows] of Object.entries({
    orders: t.orders,
    order_items: t.order_items,
    menu_items: t.menu_items,
    kds_log: t.kds_log,
    payment_receipts: t.payment_receipts,
    requests: t.requests,
  })) {
    check(`row count: ${table}`, rows.length, await count(table));
  }
  const legacySettingKeys = t.settings.map((x) => x.setting_key).sort();
  const dbSettingKeys = (await rowsOf<{ k: string }>(sql`SELECT setting_key AS k FROM settings`)).map((r) => r.k);
  check('legacy settings all present', legacySettingKeys, legacySettingKeys.filter((k) => dbSettingKeys.includes(k)));

  const statusSplit = (rows: { status: string }[]) => {
    const out: Record<string, number> = {};
    for (const r of rows) out[r.status] = (out[r.status] ?? 0) + 1;
    return sortKeys(out);
  };
  check(
    'order status split',
    statusSplit(t.orders),
    statusSplit(await rowsOf<{ status: string }>(sql`SELECT status FROM orders`)),
  );

  check(
    'orders where sum(price x qty) != items_total',
    0,
    (await one<{ n: number }>(sql`SELECT count(*) AS n FROM orders o
         LEFT JOIN (SELECT order_id, sum(price_cents * quantity) AS s FROM order_items GROUP BY order_id) i ON i.order_id = o.id
        WHERE coalesce(i.s, 0) != o.items_total_cents`)).n,
  );
  check(
    'orders where items_total + tip != grand_total',
    0,
    (await one<{ n: number }>(sql`SELECT count(*) AS n FROM orders WHERE items_total_cents + tip_cents != grand_total_cents`)).n,
  );
  check(
    'split payments that do not add up to grand_total',
    0,
    (await one<{ n: number }>(sql`SELECT count(*) AS n FROM orders WHERE payment_method_2 IS NOT NULL
          AND payment_amount_1_cents + payment_amount_2_cents != grand_total_cents`)).n,
  );

  const snapshotGrand = t.orders.reduce((a, o) => a + decimalToCents(o.grand_total), 0);
  check('sum of all grand totals (cents)', snapshotGrand, (await one<{ s: number }>(sql`SELECT sum(grand_total_cents) AS s FROM orders`)).s);

  const files = existsSync(receiptsStorageDir) ? new Set(readdirSync(receiptsStorageDir)) : new Set<string>();
  const paths = (await rowsOf<{ p: string }>(sql`SELECT image_path AS p FROM payment_receipts`)).map((r) => r.p);
  check('receipt files missing from storage', 0, paths.filter((p) => !files.has(p)).length);
  check('files in storage with no receipt row', 0, [...files].filter((f) => !paths.includes(f)).length);

  const expectedDaily = snapshotDailyTotals(snapshot);
  const actualDaily = await dbDailyTotals(db);
  const sameDaily = canonical(expectedDaily) === canonical(actualDaily);
  checks.push({
    name: 'per-day completed totals (Addis days)',
    ok: sameDaily,
    expected: `${Object.keys(expectedDaily).length} days`,
    actual: sameDaily ? `${Object.keys(actualDaily).length} days, identical` : 'differs',
  });

  const anomalies = {
    receipts_expected_amount_differs_from_order_total: (await one<{ n: number }>(sql`SELECT count(*) AS n FROM payment_receipts r JOIN orders o ON o.id = r.order_id
        WHERE r.expected_amount_cents != o.grand_total_cents`)).n,
    kds_log_rows_for_deleted_orders: (await one<{ n: number }>(sql`SELECT count(*) AS n FROM kds_log k WHERE NOT EXISTS (SELECT 1 FROM orders o WHERE o.id = k.order_id)`)).n,
    kds_log_rows_for_deleted_items: (await one<{ n: number }>(sql`SELECT count(*) AS n FROM kds_log k WHERE NOT EXISTS (SELECT 1 FROM order_items i WHERE i.id = k.order_item_id)`)).n,
  };

  return { checks, anomalies, dailyTotals: sortKeys(expectedDaily) };
}
