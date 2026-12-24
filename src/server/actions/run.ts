import { failure, type ActionResult } from '../../lib/action-result';
import { DomainError } from '../domain/errors';
import { errorMessage } from '../errors';

/**
 * Run a domain function for a Server Action. A rule refusal (a `DomainError`) becomes `{ok:false, error, message}` with
 * the legacy code and a plain message; anything unexpected is logged without details and shown as the generic
 * server message, never a stack trace.
 */
export async function runDomain<T extends object = object>(action: () => T | Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, ...(await action()) } as ActionResult<T>;
  } catch (err) {
    if (err instanceof DomainError) {
      const retry = err.extra.retry_after_seconds;
      return failure(err.code, typeof retry === 'number' ? { retryAfterSeconds: retry } : {});
    }
    console.error('server action failed:', errorMessage(err));
    return failure('server_error');
  }
}
