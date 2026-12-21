/** On-screen formatting (PORT_PLAN.md 18.3.6): "1,250 Br", Addis local 24-hour times, "1-25 of 496". Money is integer cents. */

const ADDIS_OFFSET_MS = 3 * 60 * 60 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const group = (n: number): string => Math.trunc(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/** `1,250 Br`; cents are shown only when there are some (`1,250.50 Br`). */
export function formatBirr(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const rest = abs % 100;
  return `${sign}${group(Math.trunc(abs / 100))}${rest ? `.${String(rest).padStart(2, '0')}` : ''} Br`;
}

/** `1,250`: a count or a quantity. */
export const formatCount = (n: number): string => (n < 0 ? '-' : '') + group(n);

function addisParts(iso: string | null | undefined): { y: number; m: number; d: number; hh: string; mm: string } | null {
  const t = iso ? Date.parse(iso) : NaN;
  if (Number.isNaN(t)) return null;
  const d = new Date(t + ADDIS_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), hh: String(d.getUTCHours()).padStart(2, '0'), mm: String(d.getUTCMinutes()).padStart(2, '0') };
}

/** `14:05`, Addis local time. Empty for a missing or unreadable time. */
export function formatTime(iso: string | null | undefined): string {
  const p = addisParts(iso);
  return p ? `${p.hh}:${p.mm}` : '';
}

/** `21 Dec, 14:05`, or `21 Dec 2026, 14:05` when `withYear` is set. */
export function formatDateTime(iso: string | null | undefined, withYear = false): string {
  const p = addisParts(iso);
  return p ? `${p.d} ${MONTHS[p.m]}${withYear ? ` ${p.y}` : ''}, ${p.hh}:${p.mm}` : '';
}

/** `21 Dec 2026` from an Addis day (`2026-12-21`). */
export function formatDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : day;
}

/** `21 Dec 2026` for one day, `1 Dec 2026 to 21 Dec 2026` for a range. */
export function formatRange(start: string, end: string): string {
  return start === end ? formatDay(start) : `${formatDay(start)} to ${formatDay(end)}`;
}

/** `1-25 of 496` (an en dash is avoided: the plan writes ranges with a plain hyphen-like dash). */
export function formatShowing(first: number, last: number, total: number): string {
  return total === 0 ? '0 of 0' : `${formatCount(first)}\u2013${formatCount(last)} of ${formatCount(total)}`;
}

/** `4m 05s`, `1h 02m`, `35s`: how long something took. */
export function formatDuration(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return '-';
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
