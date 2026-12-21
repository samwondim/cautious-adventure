import { errorMessage } from './error-messages';

/** What every Server Action of the staff pages returns: the legacy error code, plus a message ready to show. */
export type ActionResult<T extends object = object> = ({ ok: true } & T) | { ok: false; error: string; message: string; retryAfterSeconds?: number };

export function failure(error: string, extra: { retryAfterSeconds?: number } = {}): { ok: false; error: string; message: string; retryAfterSeconds?: number } {
  const minutes = extra.retryAfterSeconds === undefined ? null : Math.max(1, Math.ceil(extra.retryAfterSeconds / 60));
  const message =
    error === 'too_many_attempts' && minutes !== null
      ? `Too many wrong attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`
      : errorMessage(error);
  return { ok: false, error, message, ...extra };
}
