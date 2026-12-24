'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { clientIpFromHeaders, userAgentFromHeaders } from '../auth/http';
import { logoutSession } from '../auth/login';
import { SESSION_COOKIE, hashToken, isSessionToken } from '../auth/sessions';
import { getAppContext } from '../context';

/** End the session, log it, and go to the login page. Safe with no session or an expired one. */
export async function logoutAction(): Promise<void> {
  const app = await getAppContext();
  const jar = await cookies();
  const head = await headers();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (isSessionToken(token)) await logoutSession(app, hashToken(token), { ip: clientIpFromHeaders(app, head), userAgent: userAgentFromHeaders(head) });
  // Same attributes the legacy logout clears, so the browser drops the cookie.
  jar.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'strict', secure: app.config.secureCookies, path: '/', maxAge: 0 });
  redirect('/login');
}
