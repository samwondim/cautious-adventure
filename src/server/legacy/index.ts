/**
 * Dispatcher for the legacy `api/<name>.php` URLs (rewritten to
 * `/api/legacy/<name>`). Each endpoint lives in its own module; add new ones to
 * `endpoints`. The CSRF check and error handling are applied here, once.
 */
import { isSameOrigin, isStateChanging } from '../auth/csrf';
import { jsonError } from '../auth/http';
import type { AppContext } from '../context';
import { login } from './login';
import { logout } from './logout';
import type { LegacyEndpoint, LegacyMethod } from './types';

export const endpoints: Readonly<Record<string, LegacyEndpoint>> = { login, logout };

export async function dispatchLegacy(app: AppContext, req: Request, name: string): Promise<Response> {
  if (!/^[a-z0-9_]+$/.test(name) || !Object.hasOwn(endpoints, name)) return jsonError('not_found');
  const endpoint = endpoints[name]!;

  const handler = endpoint[req.method as LegacyMethod];
  if (!handler) {
    const allow = (Object.keys(endpoint) as LegacyMethod[]).join(', ');
    return jsonError('method_not_allowed', {}, { headers: { Allow: allow } });
  }
  if (isStateChanging(req.method) && !isSameOrigin(app, req)) return jsonError('bad_origin');

  try {
    return await handler({ app, req, endpoint: name });
  } catch (err) {
    console.error(`legacy endpoint ${name} failed:`, err instanceof Error ? err.message : 'unknown error');
    return jsonError('server_error');
  }
}
