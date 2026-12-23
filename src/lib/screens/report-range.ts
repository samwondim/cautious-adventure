/** The date fields next to the report buttons (PORT_PLAN.md 20.4 C5, C6). Days are `YYYY-MM-DD`. */
export const MAX_REPORT_DAYS = 366;

/** An empty field copies the other; start after end are swapped. */
export function reportRange(start: string, end: string): { start: string; end: string } {
  let s = start || end;
  let e = end || start;
  if (s > e) [s, e] = [e, s];
  return { start: s, end: e };
}

/** The error code to show before leaving the page, or null. The server checks the same limits again. */
export function rangeProblem(start: string, end: string): 'bad_dates' | 'range_too_long' | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) return 'bad_dates';
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000 + 1;
  if (!Number.isFinite(days)) return 'bad_dates';
  return days > MAX_REPORT_DAYS ? 'range_too_long' : null;
}

export const csvUrl = (start: string, end: string): string => `/api/v1/export/orders.csv?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`;
export const dailyReportUrl = (start: string, end: string): string => `/reports/daily?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`;

/** Today in Addis (UTC+3) as `YYYY-MM-DD`. */
export const addisToday = (now: Date): string => new Date(now.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
