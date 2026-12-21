/**
 * Date ranges for the reports and the CSV export (PORT_PLAN.md 18.2 and 18.4). A range is whole Addis calendar days,
 * both ends included, at most 366 days. Addis is UTC+3 all year, so a day is the UTC interval
 * `[00:00 - 3h, +24h)` and every query compares UTC ISO strings against it.
 */
import { and, eq, gte, lt } from 'drizzle-orm';
import type { Db } from '../../../db/client';
import { orders } from '../../../db/schema';
import { DomainError } from '../errors';
import { ADDIS_OFFSET_MS, addisDayStart, DAY_LENGTH_MS } from '../time';

export const MAX_RANGE_DAYS = 366;

export interface DayRange {
  /** First Addis day, `YYYY-MM-DD`. */
  start: string;
  /** Last Addis day, included. */
  end: string;
  days: number;
  /** The UTC instants the range covers: `from` (included) to `until` (excluded), as ISO strings. */
  from: string;
  until: string;
}

/** `2026-12-21` for the Addis day containing `now`. */
export function addisToday(now: Date): string {
  return new Date(now.getTime() + ADDIS_OFFSET_MS).toISOString().slice(0, 10);
}

/** The Addis day (`YYYY-MM-DD`) an instant falls on. */
export function addisDayOf(iso: string): string {
  return new Date(Date.parse(iso) + ADDIS_OFFSET_MS).toISOString().slice(0, 10);
}

/** Throws `bad_dates` for anything that is not two real days with start <= end, and `range_too_long` over 366 days. */
export function parseDayRange(start: string, end: string): DayRange {
  const from = addisDayStart(start);
  const to = addisDayStart(end);
  if (!from || !to || to < from) throw new DomainError('bad_dates');
  const days = Math.round((to.getTime() - from.getTime()) / DAY_LENGTH_MS) + 1;
  if (days > MAX_RANGE_DAYS) throw new DomainError('range_too_long');
  return { start, end, days, from: from.toISOString(), until: new Date(to.getTime() + DAY_LENGTH_MS).toISOString() };
}

export type RangeInput = { start?: string | undefined; end?: string | undefined };

/**
 * The range a report page shows: today when nothing is given, one day when only one end is given. A bad range
 * gives the error code and falls back to today, so the page can say what was wrong and still show something.
 */
export function resolveRange(input: RangeInput, now: Date): { range: DayRange; error: 'bad_dates' | 'range_too_long' | null } {
  const today = addisToday(now);
  const start = input.start || input.end || today;
  const end = input.end || input.start || today;
  try {
    return { range: parseDayRange(start, end), error: null };
  } catch (err) {
    if (err instanceof DomainError && (err.code === 'bad_dates' || err.code === 'range_too_long')) return { range: parseDayRange(today, today), error: err.code };
    throw err;
  }
}

/** The range of the same length that ends the day before `range` starts. */
export function previousRange(range: DayRange): DayRange {
  const from = Date.parse(range.from);
  const start = new Date(from - range.days * DAY_LENGTH_MS + ADDIS_OFFSET_MS).toISOString().slice(0, 10);
  const end = new Date(from - DAY_LENGTH_MS + ADDIS_OFFSET_MS).toISOString().slice(0, 10);
  return parseDayRange(start, end);
}

/** Completed orders whose completion falls in the range, oldest first. The one query the CSV export and the daily report share. */
export function completedOrdersInRange(db: Db, range: DayRange) {
  return db
    .select()
    .from(orders)
    .where(and(eq(orders.status, 'completed'), gte(orders.completedAt, range.from), lt(orders.completedAt, range.until)))
    .orderBy(orders.completedAt, orders.id)
    .all();
}
