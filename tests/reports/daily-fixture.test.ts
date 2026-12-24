import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dailyReport } from '../../src/server/domain/reports/daily';
import { parseDayRange } from '../../src/server/domain/reports/range';
import { exportOrdersCsv } from '../../src/server/domain/csv';
import { HAVE_REAL_DATA, loadFixture, openRealData, type DayFixture } from '../helpers/real-data';
import { query } from '../helpers/database';

const ADMIN = { id: 1, role: 'admin' as const };

/** One CSV record per line, quotes honoured (a field may hold a comma or a doubled quote). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const body = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (quoted) {
      if (ch === '"' && body[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') continue;
    else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  return rows;
}

// Each test runs the report for up to 87 days against 13,000 orders: slow when the whole suite runs in parallel.
describe.skipIf(!HAVE_REAL_DATA)('daily report against the per-day fixture (real-data copy)', { timeout: 120_000 }, () => {
  let real: Awaited<ReturnType<typeof openRealData>>;
  let fixture: Record<string, DayFixture>;
  beforeAll(async () => {
    real = await openRealData();
    fixture = loadFixture();
  });
  afterAll(() => real?.close());

  const days = () => Object.keys(fixture).sort();

  it('has at least ten fixture days, with split payments and cancellations among them', async () => {
    expect(days().length).toBeGreaterThanOrEqual(10);
    const split: string[] = [];
    const withCancelled: string[] = [];
    for (const d of days()) {
      const r = parseDayRange(d, d);
      if (((await query(real.db, `SELECT count(*) AS n FROM orders WHERE status='completed' AND payment_method_2 IS NOT NULL AND completed_at >= ? AND completed_at < ?`, r.from, r.until))[0] as { n: number }).n > 0) split.push(d);
      if ((await dailyReport(real, ADMIN, r)).cancelled.count > 0) withCancelled.push(d);
    }
    expect(split.length, 'days with a split payment').toBeGreaterThanOrEqual(3);
    expect(withCancelled.length, 'days with a rejected or cancelled order').toBeGreaterThanOrEqual(3);
    console.log(`daily fixture: ${days().length} days, ${split.length} with split payments, ${withCancelled.length} with cancellations`);
  });

  it('matches every fixture day to the cent: orders, items total, tips, grand total and each payment method', async () => {
    const mismatches: string[] = [];
    for (const day of days()) {
      const want = fixture[day]!;
      const report = await dailyReport(real, ADMIN, parseDayRange(day, day));
      const got = {
        orders: report.totals.orders,
        itemsTotalCents: report.totals.itemsTotalCents,
        tipCents: report.totals.tipCents,
        grandTotalCents: report.totals.grandTotalCents,
        byMethodCents: Object.fromEntries(report.byMethod.map((m): [string, number] => [m.method, m.cents]).sort(([a], [b]) => a.localeCompare(b))),
      };
      const sortedWant = { ...want, byMethodCents: Object.fromEntries(Object.entries(want.byMethodCents).sort(([a], [b]) => a.localeCompare(b))) };
      if (JSON.stringify(got) !== JSON.stringify(sortedWant)) mismatches.push(`${day}: got ${JSON.stringify(got)} want ${JSON.stringify(sortedWant)}`);
      // The by-method figures add up to the grand total, and items plus tips equal it.
      expect(Object.values(got.byMethodCents).reduce((a, b) => a + b, 0), `${day} methods sum`).toBe(want.grandTotalCents);
      expect(want.itemsTotalCents + want.tipCents, `${day} items + tips`).toBe(want.grandTotalCents);
    }
    expect(mismatches).toEqual([]);
  });

  it('a range equals the sum of its days, and a day with no sales is empty', async () => {
    const all = parseDayRange(days()[0]!, days().at(-1)!);
    const report = await dailyReport(real, ADMIN, all);
    const sum = (f: (d: DayFixture) => number) => Object.values(fixture).reduce((a, d) => a + f(d), 0);
    expect(report.totals.orders).toBe(sum((d) => d.orders));
    expect(report.totals.grandTotalCents).toBe(sum((d) => d.grandTotalCents));
    expect(report.totals.tipCents).toBe(sum((d) => d.tipCents));
    expect((await dailyReport(real, ADMIN, parseDayRange('2026-09-15', '2026-09-19'))).totals.orders).toBe(0);
  });

  it('export_csv totals equal the report totals for the same range (a day with splits and a long range)', async () => {
    for (const [start, end] of [['2026-09-13', '2026-09-13'], ['2026-09-20', '2026-09-20'], ['2026-11-01', '2026-11-30'], [days()[0]!, days().at(-1)!]] as const) {
      const report = await dailyReport(real, ADMIN, parseDayRange(start, end));
      const [header, ...rows] = parseCsv((await exportOrdersCsv(real, start, end)).body).filter((r) => r.length > 1);
      const col = (name: string) => header!.indexOf(name);
      const cents = (v: string | undefined) => Math.round(Number(v || 0) * 100);
      expect(rows.length, `${start}..${end} orders`).toBe(report.totals.orders);
      expect(rows.reduce((a, r) => a + cents(r[col('Total')]), 0), `${start}..${end} total`).toBe(report.totals.grandTotalCents);
      expect(rows.reduce((a, r) => a + cents(r[col('Tip')]), 0), `${start}..${end} tips`).toBe(report.totals.tipCents);
      const perMethod: Record<string, number> = {};
      for (const r of rows) {
        for (const n of ['1', '2']) {
          const m = r[col(`Method ${n}`)];
          if (m) perMethod[m] = (perMethod[m] ?? 0) + cents(r[col(`Amount ${n}`)]);
        }
      }
      expect(Object.fromEntries(report.byMethod.map((m) => [m.method, m.cents]))).toEqual(perMethod);
    }
  });
});
