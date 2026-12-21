/**
 * A rule refusal. Domain functions throw this with the legacy error code (and
 * any extra fields the legacy page reads, such as `table_no`). Thrown inside a
 * transaction it rolls the transaction back; the legacy handler turns it into
 * `{ok:false, error, ...extra}`.
 */
export class DomainError extends Error {
  constructor(
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = 'DomainError';
  }
}
