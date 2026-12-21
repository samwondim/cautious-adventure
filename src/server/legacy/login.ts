import { z } from 'zod';
import { signIn } from '../auth/login';
import { clientIp, json, jsonError, readJson, userAgent } from '../auth/http';
import { readSessionToken, sessionCookie } from '../auth/sessions';
import type { LegacyEndpoint } from './types';

const body = z.object({
  username: z.string().trim().min(1).max(100),
  pin: z.string().min(1).max(200),
});

export const login: LegacyEndpoint = {
  async POST({ app, req }) {
    const parsed = body.safeParse(await readJson(req));
    if (!parsed.success) return jsonError('username_and_pin_required', {}, { status: 400 });

    const result = await signIn(app, parsed.data, { ip: clientIp(app, req), userAgent: userAgent(req) }, readSessionToken(req));
    if (!result.ok) {
      return result.error === 'too_many_attempts'
        ? jsonError('too_many_attempts', { retry_after_seconds: result.retryAfterSeconds }, { headers: { 'Retry-After': String(result.retryAfterSeconds) } })
        : jsonError('invalid_login');
    }

    const headers = new Headers();
    headers.append('Set-Cookie', sessionCookie(result.token, app.config.secureCookies));
    return json({ ok: true, role: result.role, name: result.name }, { headers });
  },
};
