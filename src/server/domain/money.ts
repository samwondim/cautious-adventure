/** Money helpers. Inside the server money is integer cents; the legacy JSON carries Birr numbers. */

/** A Birr number from the client to integer cents. Null for anything that is not a finite number. */
export function birrToCents(value: unknown): number | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** `1,000`, `460`, `120.5`: the way the legacy `payment_methods` text writes an amount. */
export function formatBirrAmount(cents: number): string {
  const whole = Math.trunc(cents / 100);
  const rest = Math.abs(cents % 100);
  const grouped = Math.abs(whole).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = cents < 0 ? '-' : '';
  if (rest === 0) return `${sign}${grouped}`;
  return `${sign}${grouped}.${rest.toString().padStart(2, '0').replace(/0$/, '')}`;
}
