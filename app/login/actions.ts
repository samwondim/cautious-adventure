'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { failure } from '@/lib/action-result';
import { roleHome, safeNext } from '@/lib/safe-next';
import { clientIpFromHeaders, userAgentFromHeaders } from '@/server/auth/http';
import { signIn } from '@/server/auth/login';
import { SESSION_COOKIE, isSessionToken } from '@/server/auth/sessions';
import { getAppContext } from '@/server/context';

export interface LoginState {
  error?: string;
  message?: string;
  /** Kept so the name field is not emptied by a wrong PIN. The PIN is never sent back. */
  username?: string;
}

const form = z.object({
  username: z.string().trim().min(1).max(100),
  pin: z.string().min(1).max(200),
  next: z.string().max(300).optional(),
});

/** The `/login` page. Same sessions, lockout and log lines as the legacy `login` endpoint (see `signIn`). */
export async function loginAction(_previous: LoginState, data: FormData): Promise<LoginState> {
  const raw = { username: data.get('username'), pin: data.get('pin'), next: data.get('next') ?? undefined };
  const parsed = form.safeParse(raw);
  const typedName = typeof raw.username === 'string' ? raw.username.slice(0, 100) : '';
  if (!parsed.success) return { ...failure('username_and_pin_required'), username: typedName };

  const app = await getAppContext();
  const jar = await cookies();
  const head = await headers();
  const previous = jar.get(SESSION_COOKIE)?.value;
  const result = await signIn(
    app,
    { username: parsed.data.username, pin: parsed.data.pin },
    { ip: clientIpFromHeaders(app, head), userAgent: userAgentFromHeaders(head) },
    isSessionToken(previous) ? previous : null,
  );
  if (!result.ok) {
    const extra = result.error === 'too_many_attempts' ? { retryAfterSeconds: result.retryAfterSeconds } : {};
    return { error: result.error, message: failure(result.error, extra).message, username: parsed.data.username };
  }

  jar.set(SESSION_COOKIE, result.token, { httpOnly: true, sameSite: 'strict', secure: app.config.secureCookies, path: '/' });
  // The kitchen account only ever uses its own screen.
  redirect(result.role === 'kitchen' ? roleHome('kitchen') : (safeNext(parsed.data.next) ?? roleHome(result.role)));
}
