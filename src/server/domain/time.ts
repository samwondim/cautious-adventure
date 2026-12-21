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

/** `20261215_110940`: an instant as Addis local time, for file names. */
export function addisStamp(now: Date): string {
  const iso = new Date(now.getTime() + ADDIS_OFFSET_MS).toISOString();
  return `${iso.slice(0, 10).replaceAll('-', '')}_${iso.slice(11, 19).replaceAll(':', '')}`;
}

/** `2026-12-15 11:09`: an instant as Addis local date and time, for exports. Empty for a missing or unparsable time. */
export function addisDateTime(iso: string | null | undefined): string {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return '';
  return new Date(t + ADDIS_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
}

/** The UTC instant at which an Addis calendar day (`YYYY-MM-DD`) starts, or null for anything that is not a real date. */
export function addisDayStart(date: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const utcMidnight = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(utcMidnight.getTime()) || utcMidnight.toISOString().slice(0, 10) !== date) return null;
  return new Date(utcMidnight.getTime() - ADDIS_OFFSET_MS);
}

export const DAY_LENGTH_MS = DAY_MS;
