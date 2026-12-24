/**
 * The one role guard (PORT_PLAN.md section 6 and A8). Every legacy endpoint that
 * needs a login calls `requireStaff` first:
 *
 *   const auth = requireStaff(call, ['admin', 'cashier']);
 *   if (!auth.ok) return auth.response;
 *   // auth.staff is { id, name, role }
 */
import type { StaffRole } from '../../db/schema';
import type { AppContext } from '../context';
import { clearedSessionCookie, authenticate, readSessionToken, type SessionStaff } from './sessions';
import { jsonError } from './http';

/** The only endpoints a `kitchen` account may use, whatever roles an endpoint lists. `live` is `/api/v1` only. */
export const KITCHEN_ENDPOINTS: ReadonlySet<string> = new Set(['login', 'logout', 'whoami', 'kds_orders', 'kds_ready', 'kds_recent', 'live']);

export const ALL_ROLES: readonly StaffRole[] = ['admin', 'cashier', 'waitress', 'kitchen'];

/** What a handler knows about the call it is serving. */
export interface Call {
  app: AppContext;
  req: Request;
  /** The legacy endpoint name, for example `kds_orders`. */
  endpoint: string;
}

export type GuardResult = { ok: true; staff: SessionStaff } | { ok: false; response: Response };

export async function requireStaff(call: Call, roles: readonly StaffRole[] = ALL_ROLES): Promise<GuardResult> {
  const session = await authenticate(call.app, call.req);
  if (!session) {
    // Tell the browser to drop a cookie that no longer works.
    const headers = new Headers();
    if (readSessionToken(call.req)) headers.append('Set-Cookie', clearedSessionCookie(call.app.config.secureCookies));
    return { ok: false, response: jsonError('not_authenticated', {}, { headers }) };
  }
  const { role } = session.staff;
  const allowed = roles.includes(role) && (role !== 'kitchen' || KITCHEN_ENDPOINTS.has(call.endpoint));
  if (!allowed) return { ok: false, response: jsonError('not_allowed') };
  return { ok: true, staff: session.staff };
}
