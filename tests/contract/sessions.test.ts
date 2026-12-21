import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sessions, settings, staff } from '../../src/db/schema';
import { requireStaff, type Call } from '../../src/server/auth/guard';
import { authenticate, deleteSessionsForStaff } from '../../src/server/auth/sessions';
import { cookieFrom, legacyRequest, loginCall, T0, createTestApp, type TestApp } from '../helpers/app';

let app: TestApp;
beforeEach(() => {
  app = createTestApp();
});
afterEach(() => app.cleanup());

const callFor = (endpoint: string, cookie: string | null): Call => ({
  app,
  endpoint,
  req: legacyRequest(endpoint, { method: 'GET', cookie }),
});

async function loggedIn(name: string, role: 'admin' | 'cashier' | 'waitress' | 'kitchen' = 'cashier') {
  const id = app.addStaff({ name, pin: '1234', role });
  const res = await loginCall(name, '1234');
  return { id, cookie: cookieFrom(res.setCookie) };
}

describe('session idle timeout', () => {
  it('stays valid while requests keep arriving inside the limit, and every request refreshes last_seen_at', async () => {
    const { id, cookie } = await loggedIn('Abel');
    for (let i = 0; i < 4; i++) {
      app.advance(290); // always under 300 s since the previous request
      expect(requireStaff(callFor('get_menu', cookie)).ok).toBe(true);
    }
    const row = app.db.select().from(sessions).where(eq(sessions.staffId, id)).get()!;
    expect(row.lastSeenAt).toBe(app.now().toISOString());
    expect(app.db.select().from(staff).where(eq(staff.id, id)).get()!.lastActiveAt).toBe(app.now().toISOString());
  });

  it('expires after session_limit_seconds of idleness', async () => {
    const { cookie } = await loggedIn('Abel');
    app.advance(299);
    expect(requireStaff(callFor('get_menu', cookie)).ok).toBe(true);
    app.advance(301);
    const res = requireStaff(callFor('get_menu', cookie));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(401);
      expect(await res.response.json()).toEqual({ ok: false, error: 'not_authenticated' });
      expect(res.response.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    }
    expect(app.db.select().from(sessions).all()).toHaveLength(0); // the dead session is removed
  });

  it('reads the limit from the settings table at request time', async () => {
    const { cookie } = await loggedIn('Abel');
    app.db.update(settings).set({ value: '60' }).where(eq(settings.key, 'session_limit_seconds')).run();
    app.advance(61);
    expect(requireStaff(callFor('get_menu', cookie)).ok).toBe(false);
  });

  it('falls back to 300 s when the setting is missing or invalid', async () => {
    app.db.delete(settings).run();
    const { cookie } = await loggedIn('Abel');
    app.advance(299);
    expect(requireStaff(callFor('get_menu', cookie)).ok).toBe(true);
    app.advance(301);
    expect(requireStaff(callFor('get_menu', cookie)).ok).toBe(false);
  });

  it('gives kitchen a 12-hour idle timeout', async () => {
    const { cookie } = await loggedIn('Kitchen', 'kitchen');
    app.advance(11 * 3600);
    expect(requireStaff(callFor('kds_orders', cookie)).ok).toBe(true); // far beyond 300 s, still fine
    app.advance(11 * 3600 + 60);
    expect(requireStaff(callFor('kds_orders', cookie)).ok).toBe(true);
    app.advance(12 * 3600 + 1);
    expect(requireStaff(callFor('kds_orders', cookie)).ok).toBe(false);
  });

  it('rejects an unknown, malformed or missing cookie', () => {
    for (const cookie of [null, 'origin_session=abc', `origin_session=${'A'.repeat(43)}`, 'other=1']) {
      const res = requireStaff(callFor('get_menu', cookie));
      expect(res.ok).toBe(false);
    }
  });
});

describe('deactivation and deletion', () => {
  it('kills a live session when the account is deactivated', async () => {
    const { id, cookie } = await loggedIn('Abel');
    expect(requireStaff(callFor('get_menu', cookie)).ok).toBe(true);
    app.db.update(staff).set({ active: false }).where(eq(staff.id, id)).run();
    const res = requireStaff(callFor('get_menu', cookie));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(await res.response.json()).toEqual({ ok: false, error: 'not_authenticated' });
    expect(app.db.select().from(sessions).all()).toHaveLength(0);
  });

  it('kills a live session when the account is soft-deleted', async () => {
    const { id, cookie } = await loggedIn('Abel');
    app.db.update(staff).set({ deletedAt: T0.toISOString() }).where(eq(staff.id, id)).run();
    expect(requireStaff(callFor('get_menu', cookie)).ok).toBe(false);
  });

  it('deleteSessionsForStaff logs the account out everywhere, and only that account', async () => {
    const abel = await loggedIn('Abel');
    const second = await loginCall('Abel', '1234'); // a second tablet
    const other = await loggedIn('Leul');
    expect(app.db.select().from(sessions).all()).toHaveLength(3);
    expect(second.status).toBe(200);

    expect(deleteSessionsForStaff(app.db, abel.id)).toBe(2);
    expect(authenticate(app, callFor('x', abel.cookie).req)).toBeNull();
    expect(authenticate(app, callFor('x', other.cookie).req)).not.toBeNull();
  });
});
