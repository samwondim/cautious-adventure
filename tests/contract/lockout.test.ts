import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginAttempts, loginLog } from '../../src/db/schema';
import { beginAttempt, clearAttempts, ipAttemptKey, releaseAttempts, userAttemptKey } from '../../src/server/auth/lockout';
import { createTestApp, loginCall, type TestApp } from '../helpers/app';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  await app.addStaff({ name: 'Abel', pin: '1111' });
  await app.addStaff({ name: 'Leul', pin: '2222' });
});
afterEach(() => app.cleanup());

describe('lockout by username', () => {
  it('locks after 5 failures: the 6th attempt gets too_many_attempts, even with the right PIN', async () => {
    for (let i = 0; i < 5; i++) expect((await loginCall('Abel', '0000')).body.error).toBe('invalid_login');
    const locked = await loginCall('Abel', '1111');
    expect(locked.status).toBe(429);
    expect(locked.body).toMatchObject({ ok: false, error: 'too_many_attempts' });
    expect(locked.headers.get('retry-after')).toBe(String(15 * 60));
    expect(locked.setCookie).toBeNull();
  });

  it('applies to unknown names the same way (no enumeration through lockout)', async () => {
    for (let i = 0; i < 5; i++) await loginCall('Nobody', '0000');
    expect((await loginCall('Nobody', '0000')).body.error).toBe('too_many_attempts');
  });

  it('is case-insensitive on the name', async () => {
    for (let i = 0; i < 3; i++) await loginCall('Abel', '0000');
    for (let i = 0; i < 2; i++) await loginCall('ABEL ', '0000');
    expect((await loginCall('abel', '1111')).body.error).toBe('too_many_attempts');
  });

  it('does not affect other users', async () => {
    for (let i = 0; i < 5; i++) await loginCall('Abel', '0000');
    expect((await loginCall('Leul', '2222')).body.ok).toBe(true);
  });

  it('expires 15 minutes after the last counted failure', async () => {
    for (let i = 0; i < 5; i++) await loginCall('Abel', '0000');
    app.advance(15 * 60 - 1);
    expect((await loginCall('Abel', '1111')).body.error).toBe('too_many_attempts');
    app.advance(2);
    expect((await loginCall('Abel', '1111')).body).toMatchObject({ ok: true });
  });

  it('does not extend the lock with attempts made while locked', async () => {
    for (let i = 0; i < 5; i++) await loginCall('Abel', '0000');
    app.advance(10 * 60);
    await loginCall('Abel', '0000'); // refused, not counted
    app.advance(5 * 60 + 1);
    expect((await loginCall('Abel', '1111')).body.ok).toBe(true);
  });

  it('counts only failures inside the 15-minute window', async () => {
    for (let i = 0; i < 4; i++) await loginCall('Abel', '0000');
    app.advance(15 * 60 + 1);
    for (let i = 0; i < 4; i++) await loginCall('Abel', '0000');
    expect((await loginCall('Abel', '1111')).body.ok).toBe(true);
  });

  it('a successful login clears that username\'s failures', async () => {
    for (let i = 0; i < 4; i++) await loginCall('Abel', '0000');
    expect((await loginCall('Abel', '1111')).body.ok).toBe(true);
    for (let i = 0; i < 4; i++) await loginCall('Abel', '0000');
    expect((await loginCall('Abel', '1111')).body.ok).toBe(true); // 4 + 4 would have locked without the reset
  });

  it('cannot be beaten by concurrent guesses: at most 5 attempts are evaluated', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => loginCall('Abel', '0000')));
    expect(results.filter((r) => r.body.error === 'invalid_login')).toHaveLength(5);
    expect(results.filter((r) => r.body.error === 'too_many_attempts')).toHaveLength(7);
  });

  it('logs locked attempts as failed', async () => {
    for (let i = 0; i < 6; i++) await loginCall('Abel', '0000');
    const notes = (await app.db.select().from(loginLog).orderBy(loginLog.id)).map((l) => l.note);
    expect(notes.filter((n) => n === 'locked')).toHaveLength(1);
  });
});

describe('lockout by IP', () => {
  it('locks an IP after 20 failures across different usernames', async () => {
    for (let i = 0; i < 20; i++) await loginCall(`ghost${i}`, '0000', { ip: '10.0.0.9' });
    const res = await loginCall('Abel', '1111', { ip: '10.0.0.9' });
    expect(res.body.error).toBe('too_many_attempts');
    // another address is unaffected
    expect((await loginCall('Abel', '1111', { ip: '10.0.0.10' })).body.ok).toBe(true);
  });

  it('expires after 15 minutes', async () => {
    for (let i = 0; i < 20; i++) await loginCall(`ghost${i}`, '0000', { ip: '10.0.0.9' });
    app.advance(15 * 60 + 1);
    expect((await loginCall('Abel', '1111', { ip: '10.0.0.9' })).body.ok).toBe(true);
  });

  it('does not count successful logins against the IP', async () => {
    for (let i = 0; i < 25; i++) expect((await loginCall('Abel', '1111', { ip: '10.0.0.9' })).body.ok).toBe(true);
  });

  it('uses the last X-Forwarded-For entry, so a client cannot pick its own address', async () => {
    for (let i = 0; i < 20; i++) {
      await loginCall(`ghost${i}`, '0000', { headers: { 'x-forwarded-for': `1.1.1.${i}, 10.0.0.9` } });
    }
    expect((await loginCall('Abel', '1111', { ip: '9.9.9.9, 10.0.0.9' })).body.error).toBe('too_many_attempts');
  });

  it('skips the IP limit when the proxy is not trusted (only the username limit applies)', async () => {
    app.config.trustProxy = false;
    for (let i = 0; i < 25; i++) await loginCall(`ghost${i}`, '0000', { ip: '10.0.0.9' });
    expect((await loginCall('Abel', '1111', { ip: '10.0.0.9' })).body.ok).toBe(true);
  });
});

describe('reusable helper (admin PIN checks in phase 4)', () => {
  it('beginAttempt / releaseAttempts / clearAttempts work on any key', async () => {
    const key = { key: 'adminpin:7', limit: 3 };
    const now = app.now();
    for (let i = 0; i < 3; i++) {
      const gate = await beginAttempt(app.db, [key], now);
      expect(gate.locked).toBe(false);
    }
    expect(await beginAttempt(app.db, [key], now)).toMatchObject({ locked: true, retryAfterSeconds: 900 });

    await clearAttempts(app.db, key.key);
    const gate = await beginAttempt(app.db, [key], now);
    expect(gate.locked).toBe(false);
    if (!gate.locked) {
      await releaseAttempts(app.db, gate.attemptIds);
      expect(await app.db.select().from(loginAttempts).orderBy(loginAttempts.id)).toHaveLength(0);
    }
  });

  it('builds the documented keys and limits', () => {
    expect(userAttemptKey(' Abel ')).toEqual({ key: 'user:abel', limit: 5 });
    expect(ipAttemptKey('10.0.0.1')).toEqual({ key: 'ip:10.0.0.1', limit: 20 });
  });
});
