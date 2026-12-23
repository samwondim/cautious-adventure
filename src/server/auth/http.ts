/** Small HTTP helpers shared by the auth code and the legacy handlers. */
import type { AppContext } from '../context';

/** Legacy error code to HTTP status. The legacy pages read the JSON body whatever the status. */
export const ERROR_STATUS: Record<string, number> = {
  not_authenticated: 401,
  invalid_login: 401,
  not_allowed: 403,
  bad_origin: 403,
  too_many_attempts: 429,
  too_many_streams: 429,
  server_stopping: 503,
  method_not_allowed: 405,
  not_found: 404,
  server_error: 500,
  snapshot_failed: 500,
  reset_not_configured: 409,
};

export function json(body: unknown, init: { status?: number; headers?: HeadersInit } = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('Cache-Control', 'no-store');
  return Response.json(body, { status: init.status ?? 200, headers });
}

export function jsonError(error: string, extra: Record<string, unknown> = {}, init: { status?: number; headers?: HeadersInit } = {}): Response {
  return json({ ok: false, error, ...extra }, { status: init.status ?? ERROR_STATUS[error] ?? 400, headers: init.headers });
}

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6 = /^[0-9a-f:.]+$/i;

/**
 * The client address, or null when it cannot be trusted. Behind a reverse proxy
 * set TRUST_PROXY=true: the last `X-Forwarded-For` entry is the one the proxy
 * itself appended, so a client cannot choose it. Without a proxy, a route
 * handler has no peer address, so per-IP lockout is skipped and only the
 * per-username lockout applies.
 */
export function clientIp(app: AppContext, req: Request): string | null {
  return clientIpFromHeaders(app, req.headers);
}

/** `clientIp` for code that has request headers but no `Request` (pages and Server Actions). */
export function clientIpFromHeaders(app: AppContext, headers: Headers): string | null {
  if (!app.config.trustProxy) return null;
  const forwarded = headers.get('x-forwarded-for')?.split(',').pop()?.trim() || headers.get('x-real-ip')?.trim();
  if (!forwarded || forwarded.length > 45) return null;
  return IPV4.test(forwarded) || (forwarded.includes(':') && IPV6.test(forwarded)) ? forwarded : null;
}

export function userAgent(req: Request): string | null {
  return userAgentFromHeaders(req.headers);
}

export function userAgentFromHeaders(headers: Headers): string | null {
  return headers.get('user-agent')?.slice(0, 255) || null;
}

/** Parse a JSON body; null when it is missing or malformed. */
export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    return null;
  }
}
