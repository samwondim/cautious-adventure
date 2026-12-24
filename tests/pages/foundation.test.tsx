import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, request, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);

import Home from '../../app/page';
import LoginPage from '../../app/login/page';
import AdminHub from '../../app/(staff)/admin/page';
import { loginAction } from '../../app/login/actions';
import { logoutAction } from '../../src/server/actions/session';
import { getActionStaff, getPageStaff } from '../../src/server/auth/page';
import { SESSION_COOKIE } from '../../src/server/auth/sessions';
import { loginLog, sessions } from '../../src/db/schema';
import { safeNext } from '../../src/lib/safe-next';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
});
afterEach(() => app.cleanup());

const form = (fields: Record<string, string>): FormData => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

describe('/ is role-aware', () => {
  it('sends a visitor with no session to the login page', async () => {
    expect(await redirectOf(() => Home())).toBe('/login');
  });

  it.each([
    ['admin', '/admin'],
    ['cashier', '/cashier'],
    ['waitress', '/cashier'],
    ['kitchen', '/kds'],
  ] as const)('sends %s to %s', async (role, target) => {
    await signInAs(app, `User ${role}`, role);
    expect(await redirectOf(() => Home())).toBe(target);
  });

  it('treats an expired session like no session', async () => {
    await signInAs(app, 'Abel', 'cashier');
    app.advance(301);
    expect(await redirectOf(() => Home())).toBe('/login');
  });
});

describe('getPageStaff', () => {
  it('redirects to /login with the page to come back to', async () => {
    expect(await redirectOf(() => getPageStaff(['admin'], '/reports/daily?start=2026-12-01'))).toBe('/login?next=%2Freports%2Fdaily%3Fstart%3D2026-12-01');
  });

  it('lets a listed role in and marks another role as not allowed', async () => {
    await signInAs(app, 'Cashier', 'cashier');
    expect((await getPageStaff(['admin', 'cashier'], '/x')).ok).toBe(true);
    expect((await getPageStaff(['admin'], '/x')).ok).toBe(false);
  });

  it('sends the kitchen account to its own screen from a page that does not list it, and lets it into one that does', async () => {
    await signInAs(app, 'Kitchen', 'kitchen');
    expect(await redirectOf(() => getPageStaff(['admin', 'cashier'], '/x'))).toBe('/kds');
    expect((await getPageStaff(['admin', 'kitchen'], '/kds')).ok).toBe(true);
  });

  it('refuses a token that is not shaped like ours, without a database lookup', async () => {
    request.cookies.set(SESSION_COOKIE, "x' OR 1=1 --");
    expect(await redirectOf(() => getPageStaff(['admin'], '/x'))).toMatch(/^\/login/);
  });
});

describe('getActionStaff', () => {
  it('answers not_authenticated with no session and not_allowed for the wrong role or the kitchen', async () => {
    expect(await getActionStaff(['admin'])).toMatchObject({ ok: false, result: { error: 'not_authenticated' } });
    await signInAs(app, 'W', 'waitress');
    expect(await getActionStaff(['admin'])).toMatchObject({ ok: false, result: { error: 'not_allowed' } });
    resetRequest();
    await signInAs(app, 'K', 'kitchen');
    expect(await getActionStaff(['kitchen', 'admin'])).toMatchObject({ ok: false, result: { error: 'not_allowed' } });
  });

  it('lets a listed role through', async () => {
    const admin = await signInAs(app, 'Boss', 'admin');
    expect(await getActionStaff(['admin'])).toMatchObject({ ok: true, staff: { id: admin.id, role: 'admin' } });
  });
});

describe('/login page', () => {
  it('renders the form for a visitor, with the name and PIN labelled', async () => {
    const markup = await html(await LoginPage({ searchParams: Promise.resolve({}) }));
    expect(text(markup)).toContain('Sign in');
    expect(markup).toMatch(/<label[^>]*for="username"/);
    expect(markup).toMatch(/<label[^>]*for="pin"/);
    expect(markup).toContain('type="password"');
  });

  it('keeps a safe next in a hidden field and drops an unsafe one', async () => {
    const safe = await html(await LoginPage({ searchParams: Promise.resolve({ next: '/reports/daily' }) }));
    expect(safe).toContain('name="next"');
    const unsafe = await html(await LoginPage({ searchParams: Promise.resolve({ next: '//evil.example/x' }) }));
    expect(unsafe).not.toContain('name="next"');
  });

  it('sends someone who is already signed in to their home or to next', async () => {
    await signInAs(app, 'Boss', 'admin');
    expect(await redirectOf(async () => LoginPage({ searchParams: Promise.resolve({}) }))).toBe('/admin');
    expect(await redirectOf(async () => LoginPage({ searchParams: Promise.resolve({ next: '/reports/daily' }) }))).toBe('/reports/daily');
  });
});

describe('loginAction', () => {
  it('signs in, sets an HttpOnly Strict cookie and goes to the role home', async () => {
    await app.addStaff({ name: 'Abel', pin: '1234', role: 'cashier' });
    const target = await redirectOf(() => loginAction({}, form({ username: 'Abel', pin: '1234' })));
    expect(target).toBe('/cashier');
    const cookie = request.written.get(SESSION_COOKIE)!;
    expect(cookie.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(cookie.options).toMatchObject({ httpOnly: true, sameSite: 'strict', path: '/' });
    expect((await app.db.select().from(loginLog).orderBy(loginLog.id)).map((r) => r.event)).toEqual(['login']);
  });

  it('follows a safe next but ignores a foreign one', async () => {
    await app.addStaff({ name: 'Boss', pin: '1234', role: 'admin' });
    expect(await redirectOf(() => loginAction({}, form({ username: 'Boss', pin: '1234', next: '/reports/daily?start=2026-12-01' })))).toBe('/reports/daily?start=2026-12-01');
    resetRequest();
    expect(await redirectOf(() => loginAction({}, form({ username: 'Boss', pin: '1234', next: 'https://evil.example' })))).toBe('/admin');
    resetRequest();
    expect(await redirectOf(() => loginAction({}, form({ username: 'Boss', pin: '1234', next: '/\\evil.example' })))).toBe('/admin');
  });

  it('sends the kitchen account to its screen whatever next says', async () => {
    await app.addStaff({ name: 'Kitchen', pin: '1234', role: 'kitchen' });
    expect(await redirectOf(() => loginAction({}, form({ username: 'Kitchen', pin: '1234', next: '/reports/daily' })))).toBe('/kds');
  });

  it('answers a wrong PIN with a plain message, keeps the name, never the PIN, and sets no cookie', async () => {
    await app.addStaff({ name: 'Abel', pin: '1234', role: 'cashier' });
    const state = await loginAction({}, form({ username: 'Abel', pin: '9999' }));
    expect(state).toMatchObject({ error: 'invalid_login', username: 'Abel' });
    expect(state.message).toContain('do not match');
    expect(JSON.stringify(state)).not.toContain('9999');
    expect(request.written.has(SESSION_COOKIE)).toBe(false);
  });

  it('asks for both fields', async () => {
    expect(await loginAction({}, form({ username: '', pin: '' }))).toMatchObject({ error: 'username_and_pin_required' });
    expect(await loginAction({}, form({ username: 'Abel', pin: '' }))).toMatchObject({ error: 'username_and_pin_required', username: 'Abel' });
  });

  it('locks the name after five wrong PINs, with the same counter as the legacy login', async () => {
    await app.addStaff({ name: 'Abel', pin: '1234', role: 'cashier' });
    for (let i = 0; i < 5; i++) await loginAction({}, form({ username: 'Abel', pin: '0000' }));
    const locked = await loginAction({}, form({ username: 'Abel', pin: '1234' }));
    expect(locked).toMatchObject({ error: 'too_many_attempts' });
    expect(locked.message).toMatch(/Try again in \d+ minutes?/);
  });

  it('replaces the session the browser still held', async () => {
    const first = await signInAs(app, 'Abel', 'cashier');
    expect(await app.db.select().from(sessions).orderBy(sessions.id)).toHaveLength(1);
    await redirectOf(() => loginAction({}, form({ username: 'Abel', pin: '1234' })));
    const rows = await app.db.select().from(sessions).orderBy(sessions.id);
    expect(rows).toHaveLength(1);
    expect(request.cookies.get(SESSION_COOKIE)).not.toBe(first.cookie.slice(first.cookie.indexOf('=') + 1));
  });
});

describe('logoutAction', () => {
  it('ends the session, logs it, clears the cookie and goes to /login', async () => {
    await signInAs(app, 'Abel', 'cashier');
    expect(await redirectOf(() => logoutAction())).toBe('/login');
    expect(await app.db.select().from(sessions).orderBy(sessions.id)).toHaveLength(0);
    expect((await app.db.select().from(loginLog).orderBy(loginLog.id)).map((r) => r.event)).toContain('logout');
    expect(request.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it('is safe with no session', async () => {
    expect(await redirectOf(() => logoutAction())).toBe('/login');
  });
});

describe('/admin hub', () => {
  it('shows the Super Admin the pages; no session goes to login; others are not allowed', async () => {
    expect(await redirectOf(() => AdminHub())).toBe('/login?next=%2Fadmin');
    await signInAs(app, 'Boss', 'admin');
    const markup = text(await html(await AdminHub()));
    for (const label of ['Daily report', 'Kitchen report', 'Receipts', 'Staff and access', 'Backups', 'QR codes']) expect(markup).toContain(label);
    resetRequest();
    await signInAs(app, 'Cash', 'cashier');
    expect(text(await html(await AdminHub()))).toContain('Not allowed');
    resetRequest();
    await signInAs(app, 'Kit', 'kitchen');
    expect(await redirectOf(() => AdminHub())).toBe('/kds');
  });
});

describe('safeNext', () => {
  it.each(['/reports/daily', '/reports/daily?start=2026-12-01&end=2026-12-02', '/admin/staff?view=failed'])('accepts %s', (v) => expect(safeNext(v)).toBe(v));
  it.each([null, undefined, '', 'reports', '//evil.example', 'https://evil.example', '/\\evil.example', '/a\nb', '/login', '/login?next=/x', `/${'a'.repeat(400)}`])('refuses %j', (v) => expect(safeNext(v)).toBeNull());
});
