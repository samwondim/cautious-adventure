import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginLog, sessions, staff, STAFF_ROLES } from '../../src/db/schema';
import { hashToken } from '../../src/server/auth/sessions';
import { callLegacy, cookieFrom, loginCall, T0, type TestApp, createTestApp } from '../helpers/app';

let app: TestApp;
beforeEach(() => {
  app = createTestApp();
});
afterEach(() => app.cleanup());

describe('login', () => {
  it.each(STAFF_ROLES)('succeeds for a %s with the legacy response shape', async (role) => {
    app.addStaff({ name: `User ${role}`, pin: '4821', role });
    const res = await loginCall(`User ${role}`, '4821');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, role, name: `User ${role}` });
  });

  it('sets an HTTP-only, SameSite=Strict cookie, Secure only when configured', async () => {
    app.addStaff({ name: 'Abel', pin: '1111' });
    const plain = await loginCall('Abel', '1111');
    expect(plain.setCookie).toMatch(/^origin_session=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict$/);

    app.config.secureCookies = true;
    const secure = await loginCall('Abel', '1111');
    expect(secure.setCookie).toMatch(/; HttpOnly; SameSite=Strict; Secure$/);
  });

  it('stores only the SHA-256 of the token', async () => {
    const id = app.addStaff({ name: 'Abel', pin: '1111' });
    const res = await loginCall('Abel', '1111');
    const token = cookieFrom(res.setCookie).split('=')[1]!;
    const rows = app.db.select().from(sessions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: hashToken(token), staffId: id });
    expect(JSON.stringify(rows)).not.toContain(token);
  });

  it('matches the name case-insensitively and ignores surrounding spaces', async () => {
    app.addStaff({ name: 'Abel', pin: '1111' });
    expect((await loginCall('  abel ', '1111')).body).toMatchObject({ ok: true, name: 'Abel' });
  });

  it('updates last_login_at and writes a login log row without the PIN', async () => {
    const id = app.addStaff({ name: 'Abel', pin: '1111' });
    await loginCall('Abel', '1111', { ip: '10.0.0.5' });
    expect(app.db.select().from(staff).where(eq(staff.id, id)).get()!.lastLoginAt).toBe(T0.toISOString());
    const log = app.db.select().from(loginLog).all();
    expect(log).toEqual([
      expect.objectContaining({ event: 'login', staffId: id, username: 'Abel', device: 'vitest-agent', ip: '10.0.0.5' }),
    ]);
  });

  describe('failures', () => {
    beforeEach(() => {
      app.addStaff({ name: 'Abel', pin: '1111' });
      app.addStaff({ name: 'Off', pin: '2222', active: false });
      app.addStaff({ name: 'NoPin', pin: null, active: false });
      app.addStaff({ name: 'Gone', pin: '3333', deleted: true });
    });

    it('gives the same invalid_login answer for wrong PIN, unknown user, inactive, PIN-less and deleted', async () => {
      const results = await Promise.all([
        loginCall('Abel', '9999'),
        loginCall('Nobody', '1111'),
        loginCall('Off', '2222'),
        loginCall('NoPin', '1234'),
        loginCall('Gone', '3333'),
      ]);
      for (const r of results) {
        expect(r.status).toBe(401);
        expect(r.body).toEqual({ ok: false, error: 'invalid_login' });
        expect(r.setCookie).toBeNull();
      }
      expect(app.db.select().from(sessions).all()).toHaveLength(0);
    });

    it.each([
      ['empty body', {}],
      ['missing pin', { username: 'Abel' }],
      ['missing username', { pin: '1111' }],
      ['blank username', { username: '   ', pin: '1111' }],
      ['empty pin', { username: 'Abel', pin: '' }],
      ['wrong types', { username: 'Abel', pin: { $gt: '' } }],
      ['malformed JSON', '{not json'],
    ])('%s -> username_and_pin_required', async (_label, body) => {
      const res = await callLegacy('login', { body });
      expect(res.status).toBe(400);
      expect(res.body).toEqual({ ok: false, error: 'username_and_pin_required' });
    });

    it('logs failures with the reason, the account when known, and never the PIN', async () => {
      await loginCall('Abel', '9999', { ip: '10.0.0.5' });
      await loginCall('Nobody', '8888');
      await loginCall('Off', '2222');
      const log = app.db.select().from(loginLog).all();
      expect(log.map((l) => [l.event, l.username, l.note])).toEqual([
        ['failed', 'Abel', 'wrong_pin'],
        ['failed', 'Nobody', 'unknown_user'],
        ['failed', 'Off', 'inactive'],
      ]);
      expect(log[0]!.staffId).not.toBeNull();
      expect(log[1]!.staffId).toBeNull();
      const dump = JSON.stringify(log) + JSON.stringify(app.db.select().from(staff).all().map((s) => s.lastLoginAt));
      for (const pin of ['9999', '8888']) expect(dump).not.toContain(pin);
    });

    it('does not update last_login_at on failure', async () => {
      await loginCall('Abel', '9999');
      expect(app.db.select().from(staff).where(eq(staff.name, 'Abel')).get()!.lastLoginAt).toBeNull();
    });
  });

  it('replaces the session the browser already held', async () => {
    app.addStaff({ name: 'Abel', pin: '1111' });
    const first = await loginCall('Abel', '1111');
    await loginCall('Abel', '1111', { cookie: cookieFrom(first.setCookie) });
    expect(app.db.select().from(sessions).all()).toHaveLength(1);
  });
});

describe('logout', () => {
  it('deletes the session, clears the cookie, logs it, and the cookie stops working', async () => {
    const id = app.addStaff({ name: 'Abel', pin: '1111' });
    app.addStaff({ name: 'Admin', pin: '2222', role: 'admin' });
    const cookie = cookieFrom((await loginCall('Abel', '1111')).setCookie);

    const res = await callLegacy('logout', { cookie });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
    expect(res.setCookie).toMatch(/^origin_session=; .*Max-Age=0/);
    expect(app.db.select().from(sessions).all()).toHaveLength(0);
    expect(app.db.select().from(loginLog).where(eq(loginLog.event, 'logout')).all()).toEqual([
      expect.objectContaining({ staffId: id, username: 'Abel' }),
    ]);
  });

  it('is {ok:true} without a session too', async () => {
    const res = await callLegacy('logout');
    expect(res).toMatchObject({ status: 200, body: { ok: true } });
    expect(app.db.select().from(loginLog).all()).toHaveLength(0);
  });

  it('works for a kitchen account', async () => {
    app.addStaff({ name: 'Kitchen', pin: '1234', role: 'kitchen' });
    const cookie = cookieFrom((await loginCall('Kitchen', '1234')).setCookie);
    expect((await callLegacy('logout', { cookie })).body).toEqual({ ok: true });
    expect(app.db.select().from(sessions).all()).toHaveLength(0);
  });
});
