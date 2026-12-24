import { clientIp, json, userAgent } from '../auth/http';
import { logoutSession } from '../auth/login';
import { clearedSessionCookie, hashToken, readSessionToken } from '../auth/sessions';
import type { LegacyEndpoint } from './types';

/** Idempotent: with no session, an expired one or a valid one the answer is `{ok:true}` and the cookie is cleared. */
export const logout: LegacyEndpoint = {
  async POST({ app, req }) {
    const token = readSessionToken(req);
    if (token) await logoutSession(app, hashToken(token), { ip: clientIp(app, req), userAgent: userAgent(req) });
    const headers = new Headers();
    headers.append('Set-Cookie', clearedSessionCookie(app.config.secureCookies));
    return json({ ok: true }, { headers });
  },
};
