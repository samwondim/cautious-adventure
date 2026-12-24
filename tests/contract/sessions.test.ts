import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sessions, settings, staff } from '../../src/db/schema';
import { requireStaff, type Call } from '../../src/server/auth/guard';
import { authenticate, deleteSessionsForStaff } from '../../src/server/auth/sessions';
import { cookieFrom, legacyRequest, loginCall, T0, createTestApp, type TestApp } from '../helpers/app';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
});
afterEach(() => app.cleanup());

const callFor = (endpoint: string, cookie: string | null): Call => ({
  app,
  endpoint,
  req: legacyRequest(endpoint, { method: 'GET', cookie }),
});

async function loggedIn(name: string, role: 'admin' | 'cashier' | 'waitress' | 'kitchen' = 'cashier') {
  const id = await app.addStaff({ name, pin: '1234', role });
  const res = await loginCall(name, '1234');
  return { id, cookie: cookieFrom(res.setCookie) };
}

describe('session idle timeout', () => {
  it('stays valid while requests keep arriving inside the limit, and refreshes last_seen_at', async () => {
    const { id, cookie } = await loggedIn('Abel');
    for (let i = 0; i < 4; i++) {
      app.advance(290); // always under 300 s since the previous request
      expect((await requireStaff(callFor('get_menu', cookie))).ok).toBe(true);
    }
    const row = (await app.db.select().from(sessions).where(eq(sessions.staffId, id)).orderBy(sessions.id))[0]!;
    expect(row.lastSeenAt).toBe(app.now().toISOString());
    expect((await app.db.select().from(staff).where(eq(staff.id, id)))[0]!.lastActiveAt).toBe(app.now().toISOString());
  });

  it('expires after session_limit_seconds of idleness', async () => {
    const { cookie } = await loggedIn('Abel');
    app.advance(299);
    expect((await requireStaff(callFor('get_menu', cookie))).ok).toBe(true);
    app.advance(301);
    const res = await requireStaff(callFor('get_menu', cookie));
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.response.status).toBe(401);
      expect(await res.response.json()).toEqual({ ok: false, error: 'not_authenticated' });
      expect(res.response.headers.get('set-cookie')).toMatch(/Max-Age=0/);
    }
    expect(await app.db.select().from(sessions).orderBy(sessions.id)).toHaveLength(0); // the dead session is removed
  });

  it('reads the limit from the settings table at request time', async () => {
    const { cookie } = await loggedIn('Abel');
    await app.db.update(settings).set({ value: '60' }).where(eq(settings.key, 'session_limit_seconds'));
    app.advance(61);
    expect((await requireStaff(callFor('get_menu', cookie))).ok).toBe(false);
  });

  it('falls back to 300 s when the setting is missing or invalid', async () => {
    await app.db.delete(settings);
    const { cookie } = await loggedIn('Abel');
    app.advance(299);
    expect((await requireStaff(callFor('get_menu', cookie))).ok).toBe(true);
    app.advance(301);
    expect((await requireStaff(callFor('get_menu', cookie))).ok).toBe(false);
  });

  it('gives kitchen a 12-hour idle timeout', async () => {
    const { cookie } = await loggedIn('Kitchen', 'kitchen');
    app.advance(11 * 3600);
    expect((await requireStaff(callFor('kds_orders', cookie))).ok).toBe(true); // far beyond 300 s, still fine
    app.advance(11 * 3600 + 60);
    expect((await requireStaff(callFor('kds_orders', cookie))).ok).toBe(true);
    app.advance(12 * 3600 + 1);
    expect((await requireStaff(callFor('kds_orders', cookie))).ok).toBe(false);
  });

  it('rejects an unknown, malformed or missing cookie', async () => {
    for (const cookie of [null, 'origin_session=abc', `origin_session=${'A'.repeat(43)}`, 'other=1']) {
      const res = await requireStaff(callFor('get_menu', cookie));
      expect(res.ok).toBe(false);
    }
  });
});

describe('throttled activity writes', () => {
  const seen = async (id: number) => (await app.db.select().from(sessions).where(eq(sessions.staffId, id)).orderBy(sessions.id))[0]!.lastSeenAt;
  const active = async (id: number) => (await app.db.select().from(staff).where(eq(staff.id, id)))[0]!.lastActiveAt;

  it('writes last_seen_at and last_active_at at most once every 30 seconds', async () => {
    const { id, cookie } = await loggedIn('Abel');
    const loginAt = app.now().toISOString();
    for (let i = 0; i < 10; i++) {
      app.advance(2); // a polling screen: 20 seconds of requests
      expect((await requireStaff(callFor('get_orders', cookie))).ok).toBe(true);
    }
    expect(await seen(id)).toBe(loginAt);
    expect(await active(id)).not.toBe(app.now().toISOString());

    app.advance(10); // 30 seconds since the stored time
    expect((await requireStaff(callFor('get_orders', cookie))).ok).toBe(true);
    expect(await seen(id)).toBe(app.now().toISOString());
    expect(await active(id)).toBe(app.now().toISOString());
    expect((await app.db.select().from(sessions).orderBy(sessions.id))[0]!.expiresAt).toBe(new Date(app.now().getTime() + 300_000).toISOString());

    const written = app.now().toISOString();
    app.advance(29);
    await requireStaff(callFor('get_orders', cookie));
    expect(await seen(id)).toBe(written);
  });

  it('counts writes: a minute of polling every 4 seconds touches the row at most twice', async () => {
    const { cookie } = await loggedIn('Abel');
    let writes = 0;
    let last = (await app.db.select().from(sessions).orderBy(sessions.id))[0]!.lastSeenAt;
    for (let i = 0; i < 15; i++) {
      app.advance(4);
      await requireStaff(callFor('get_orders', cookie));
      const now = (await app.db.select().from(sessions).orderBy(sessions.id))[0]!.lastSeenAt;
      if (now !== last) writes++;
      last = now;
    }
    expect(writes).toBeLessThanOrEqual(2);
    expect(writes).toBeGreaterThanOrEqual(1);
  });

  it('keeps a session that is used regularly alive well past the idle limit', async () => {
    const { cookie } = await loggedIn('Abel');
    for (let i = 0; i < 100; i++) {
      app.advance(5); // 500 seconds in all, over the 300 s limit
      expect((await requireStaff(callFor('get_orders', cookie))).ok, `request ${i}`).toBe(true);
    }
  });

  it('still expires an idle session, and a request just past the limit is refused', async () => {
    const { cookie } = await loggedIn('Abel');
    for (let i = 0; i < 5; i++) {
      app.advance(5);
      await requireStaff(callFor('get_orders', cookie)); // unwritten (inside 30 s)
    }
    app.advance(280); // 305 s after the stored time
    expect((await requireStaff(callFor('get_orders', cookie))).ok).toBe(false);
    expect(await app.db.select().from(sessions).orderBy(sessions.id)).toHaveLength(0);
  });

  it('the idle limit is measured from the stored time, so a throttled request does not extend it', async () => {
    const { cookie } = await loggedIn('Abel');
    app.advance(20);
    expect((await requireStaff(callFor('get_orders', cookie))).ok).toBe(true); // not written
    app.advance(281); // 301 s after login, 281 after the last (unwritten) request
    expect((await requireStaff(callFor('get_orders', cookie))).ok).toBe(false);
  });

  it('writes sooner when the idle limit is short (a tenth of it), so a short limit stays precise', async () => {
    await app.db.update(settings).set({ value: '60' }).where(eq(settings.key, 'session_limit_seconds'));
    const { id, cookie } = await loggedIn('Abel');
    app.advance(5);
    await requireStaff(callFor('get_orders', cookie));
    expect(await seen(id)).toBe(T0.toISOString());
    app.advance(1); // 6 s = a tenth of 60 s
    await requireStaff(callFor('get_orders', cookie));
    expect(await seen(id)).toBe(app.now().toISOString());
  });

  it('repairs a stored time in the future (the clock moved back)', async () => {
    const { id, cookie } = await loggedIn('Abel');
    app.advance(-100);
    expect((await requireStaff(callFor('get_orders', cookie))).ok).toBe(true);
    expect(await seen(id)).toBe(app.now().toISOString());
  });
});

describe('deactivation and deletion', () => {
  it('kills a live session when the account is deactivated', async () => {
    const { id, cookie } = await loggedIn('Abel');
    expect((await requireStaff(callFor('get_menu', cookie))).ok).toBe(true);
    await app.db.update(staff).set({ active: false }).where(eq(staff.id, id));
    const res = await requireStaff(callFor('get_menu', cookie));
    expect(res.ok).toBe(false);
    if (!res.ok) expect(await res.response.json()).toEqual({ ok: false, error: 'not_authenticated' });
    expect(await app.db.select().from(sessions).orderBy(sessions.id)).toHaveLength(0);
  });

  it('kills a live session when the account is soft-deleted', async () => {
    const { id, cookie } = await loggedIn('Abel');
    await app.db.update(staff).set({ deletedAt: T0.toISOString() }).where(eq(staff.id, id));
    expect((await requireStaff(callFor('get_menu', cookie))).ok).toBe(false);
  });

  it('deleteSessionsForStaff logs the account out everywhere, and only that account', async () => {
    const abel = await loggedIn('Abel');
    const second = await loginCall('Abel', '1234'); // a second tablet
    const other = await loggedIn('Leul');
    expect(await app.db.select().from(sessions).orderBy(sessions.id)).toHaveLength(3);
    expect(second.status).toBe(200);

    expect(await deleteSessionsForStaff(app.db, abel.id)).toBe(2);
    expect(await authenticate(app, callFor('x', abel.cookie).req)).toBeNull();
    expect(await authenticate(app, callFor('x', other.cookie).req)).not.toBeNull();
  });
});
