/**
 * CSRF defence (PORT_PLAN.md section 6.3): the session cookie is SameSite=Strict
 * and every state-changing request must come from the app's own origin. The
 * `Origin` header is checked, with `Referer` as the fallback. Legacy pages send
 * same-origin POSTs, so they need no change.
 */
import type { AppContext } from '../context';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isStateChanging(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}

function hostOf(value: string): string | null {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null; // includes the literal "null" Origin sent by sandboxed pages
  }
}

function ownHosts(app: AppContext, req: Request): Set<string> {
  const hosts = new Set<string>();
  const forwarded = app.config.trustProxy ? req.headers.get('x-forwarded-host') : null;
  const own = forwarded?.split(',')[0]?.trim() || req.headers.get('host') || hostOf(req.url);
  if (own) hosts.add(own.toLowerCase());
  for (const origin of app.config.allowedOrigins) {
    const host = hostOf(origin);
    if (host) hosts.add(host);
  }
  return hosts;
}

/** True when a state-changing request may proceed. Safe methods always pass. */
export function isSameOrigin(app: AppContext, req: Request): boolean {
  if (!isStateChanging(req.method)) return true;
  const source = req.headers.get('origin') ?? req.headers.get('referer');
  if (!source) return false;
  const host = hostOf(source);
  return host !== null && ownHosts(app, req).has(host);
}
