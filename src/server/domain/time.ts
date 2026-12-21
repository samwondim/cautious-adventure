/** Time helpers for the legacy JSON contract. Times leave the server as UTC ISO strings. */

/** Addis Ababa is UTC+3 all year (no daylight saving). */
export const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Addis calendar day containing `now`, as a half-open UTC interval `[start, end)`. */
export function addisDayRange(now: Date): { start: string; end: string } {
  const local = now.getTime() + ADDIS_OFFSET_MS;
  const startMs = Math.floor(local / DAY_MS) * DAY_MS - ADDIS_OFFSET_MS;
  return { start: new Date(startMs).toISOString(), end: new Date(startMs + DAY_MS).toISOString() };
}

/** Whole seconds from `iso` to `now`, never negative. A missing or unparsable time counts as 0. */
export function secondsSince(iso: string | null | undefined, now: Date): number {
  if (!iso) return 0;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? 0 : Math.max(0, Math.floor((now.getTime() - t) / 1000));
}

/** Integer cents to the Birr number the legacy JavaScript does arithmetic on. */
export const birr = (cents: number): number => cents / 100;
