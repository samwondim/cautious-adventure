/**
 * Value conversions from the legacy snapshot (PHP/MySQL) to the new schema.
 * All functions are strict: unexpected input throws, so a bad row fails the
 * import instead of being stored wrongly.
 */

/** Addis Ababa is UTC+3 with no daylight saving time. */
export const ADDIS_OFFSET_MINUTES = 180;

const DECIMAL_RE = /^(-?)(\d+)(?:\.(\d{1,2}))?$/;
const LEGACY_DATETIME_RE = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/;

/** "710.00" -> 71000. Exact (string arithmetic, no floating point). */
export function decimalToCents(value: string): number {
  const m = DECIMAL_RE.exec(value);
  if (!m) throw new Error(`Not a decimal amount: ${JSON.stringify(value)}`);
  const [, sign, whole, frac = ''] = m;
  const cents = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) throw new Error(`Amount out of range: ${value}`);
  return sign === '-' ? -cents : cents;
}

export function decimalToCentsOrNull(value: string | null): number | null {
  return value === null ? null : decimalToCents(value);
}

/** Legacy local Addis time "2026-09-10 16:06:13" -> UTC ISO "2026-09-10T13:06:13.000Z". */
export function addisToUtc(value: string): string {
  const m = LEGACY_DATETIME_RE.exec(value);
  if (!m) throw new Error(`Not a legacy datetime: ${JSON.stringify(value)}`);
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number];
  const utcMs = Date.UTC(y, mo - 1, d, h, mi, s) - ADDIS_OFFSET_MINUTES * 60_000;
  const date = new Date(utcMs);
  // Reject impossible dates such as 2026-02-30, which Date.UTC would roll over.
  const check = new Date(utcMs + ADDIS_OFFSET_MINUTES * 60_000);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new Error(`Invalid calendar date: ${value}`);
  }
  return date.toISOString();
}

export function addisToUtcOrNull(value: string | null): string | null {
  return value === null ? null : addisToUtc(value);
}

/** UTC ISO -> the Addis calendar day "YYYY-MM-DD" it falls on. */
export function utcToAddisDay(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`Not an ISO datetime: ${iso}`);
  return new Date(ms + ADDIS_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

/** Legacy calendar day of a legacy local datetime string. */
export function legacyDay(value: string): string {
  if (!LEGACY_DATETIME_RE.test(value)) throw new Error(`Not a legacy datetime: ${JSON.stringify(value)}`);
  return value.slice(0, 10);
}

/** MySQL TINYINT(1) flag -> boolean. Only 0 and 1 are accepted. */
export function flag(value: number): boolean {
  if (value === 0) return false;
  if (value === 1) return true;
  throw new Error(`Not a 0/1 flag: ${value}`);
}

/** Unix seconds (as stored in legacy settings) -> UTC ISO. */
export function unixToUtc(seconds: number): string {
  return new Date(seconds * 1000).toISOString();
}

// ---- Reverse conversions, used by the backup export (src/server/domain/backup-format.ts) ----

/** 71000 -> "710.00". Exact (integer arithmetic), the inverse of `decimalToCents`. */
export function centsToDecimal(cents: number): string {
  if (!Number.isSafeInteger(cents)) throw new Error(`Not an integer amount of cents: ${cents}`);
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function centsToDecimalOrNull(cents: number | null): string | null {
  return cents === null ? null : centsToDecimal(cents);
}

/** UTC ISO "2026-09-10T13:06:13.000Z" -> legacy local Addis time "2026-09-10 16:06:13". The inverse of `addisToUtc`. */
export function utcToAddis(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) throw new Error(`Not an ISO datetime: ${JSON.stringify(iso)}`);
  return new Date(ms + ADDIS_OFFSET_MINUTES * 60_000).toISOString().slice(0, 19).replace('T', ' ');
}

export function utcToAddisOrNull(iso: string | null): string | null {
  return iso === null ? null : utcToAddis(iso);
}

/** Boolean -> the legacy 0/1 flag. The inverse of `flag`. */
export const toFlag = (value: boolean): 0 | 1 => (value ? 1 : 0);

/** An instant as the legacy `generated_at`: `2026-12-18T11:00:32+03:00`. */
export function legacyGeneratedAt(now: Date): string {
  return `${new Date(now.getTime() + ADDIS_OFFSET_MINUTES * 60_000).toISOString().slice(0, 19)}+03:00`;
}
