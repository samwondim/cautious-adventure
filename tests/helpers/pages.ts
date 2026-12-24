import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import type { StaffRole } from '../../src/db/schema';
import { SESSION_COOKIE } from '../../src/server/auth/sessions';
import { cookieFrom, loginCall, type TestApp } from './app';
import { request } from './next-headers-mock';

/** Render a page component's result to HTML, the way a request would (client components render on the server too). */
export async function html(page: ReactElement | Promise<ReactElement>): Promise<string> {
  return renderToStaticMarkup(await page);
}

/** Log in through the legacy endpoint (so the session is a real one) and put its cookie on the mocked request. */
export async function signInAs(app: TestApp, name: string, role: StaffRole, pin = '1234'): Promise<{ id: number; cookie: string }> {
  const id = await app.addStaff({ name, pin, role });
  const cookie = cookieFrom((await loginCall(name, pin)).setCookie);
  request.cookies.set(SESSION_COOKIE, cookie.slice(cookie.indexOf('=') + 1));
  return { id, cookie };
}

export const ROLES: StaffRole[] = ['admin', 'cashier', 'waitress', 'kitchen'];

/** Plain text of rendered HTML, for "the page says X" checks. */
export const text = (markup: string): string =>
  markup
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/\s+/g, ' ');
