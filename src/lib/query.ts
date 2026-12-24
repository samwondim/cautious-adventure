/** The first value of a query parameter, trimmed; empty when absent. Next gives an array for a repeated parameter. */
export function param(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? '';
}

/** `?a=1&b=2` from the entries that have a value; empty string when none. */
export function queryString(values: Record<string, string | number | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value !== null && value !== undefined && value !== '') params.set(key, String(value));
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** A record id from the address bar, or null for anything that is not a positive whole number. */
export function idParam(value: string | string[] | undefined | null): number | null {
  const text = param(value ?? undefined);
  return /^[1-9]\d{0,9}$/.test(text) ? Number(text) : null;
}
