import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginLog, sessions } from '../../src/db/schema';
import { callLegacy, cookieFrom, loginCall, createTestApp, type TestApp } from '../helpers/app';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  await app.addStaff({ name: 'Abel', pin: '1111' });
});
afterEach(() => app.cleanup());

describe('CSRF: Origin check on state-changing requests', () => {
  const login = { username: 'Abel', pin: '1111' };

  it('accepts a same-origin POST', async () => {
    expect((await callLegacy('login', { body: login })).body.ok).toBe(true);
  });

  it('rejects a POST from another origin with bad_origin / 403, before any work is done', async () => {
    const res = await callLegacy('login', { body: login, origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ ok: false, error: 'bad_origin' });
    expect(res.setCookie).toBeNull();
    expect(await app.db.select().from(sessions).orderBy(sessions.id)).toHaveLength(0);
    expect(await app.db.select().from(loginLog).orderBy(loginLog.id)).toHaveLength(0);
  });

  it('rejects a lookalike host, a different port, and the literal "null" origin', async () => {
    for (const origin of ['http://localhost:3000.evil.example', 'http://localhost:3001', 'null', 'not a url']) {
      expect((await callLegacy('login', { body: login, origin })).body.error).toBe('bad_origin');
    }
  });

  it('rejects a POST with neither Origin nor Referer', async () => {
    expect((await callLegacy('login', { body: login, origin: null })).body.error).toBe('bad_origin');
  });

  it('falls back to Referer when there is no Origin', async () => {
    const ok = await callLegacy('login', { body: login, origin: null, referer: 'http://localhost:3000/cashier.html' });
    expect(ok.body.ok).toBe(true);
    const bad = await callLegacy('login', { body: login, origin: null, referer: 'https://evil.example/x' });
    expect(bad.body.error).toBe('bad_origin');
  });

  it('prefers Origin over Referer', async () => {
    const res = await callLegacy('login', { body: login, origin: 'https://evil.example', referer: 'http://localhost:3000/' });
    expect(res.body.error).toBe('bad_origin');
  });

  it('protects logout too, so a foreign page cannot log a user out', async () => {
    const cookie = cookieFrom((await loginCall('Abel', '1111')).setCookie);
    expect((await callLegacy('logout', { cookie, origin: 'https://evil.example' })).body.error).toBe('bad_origin');
    expect(await app.db.select().from(sessions).orderBy(sessions.id)).toHaveLength(1);
  });

  it('honours the configured extra origins and the proxy-forwarded host', async () => {
    app.config.allowedOrigins = ['https://origin.example'];
    expect((await callLegacy('login', { body: login, origin: 'https://origin.example' })).body.ok).toBe(true);

    app.config.allowedOrigins = [];
    const viaProxy = { body: login, origin: 'https://pos.example', headers: { 'x-forwarded-host': 'pos.example' } };
    expect((await callLegacy('login', viaProxy)).body.ok).toBe(true);
    app.config.trustProxy = false; // the header means nothing unless the proxy is trusted
    expect((await callLegacy('login', viaProxy)).body.error).toBe('bad_origin');
  });
});

describe('legacy routing', () => {
  it('returns 404 JSON for an unknown endpoint, including prototype names', async () => {
    for (const name of ['nope', 'delete_everything', 'constructor', '__proto__', 'toString', '../login']) {
      const res = await callLegacy(name);
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ ok: false, error: 'not_found' });
    }
  });

  it('returns 405 JSON with Allow for an unsupported method', async () => {
    const res = await callLegacy('login', { method: 'GET' });
    expect(res.status).toBe(405);
    expect(res.body).toEqual({ ok: false, error: 'method_not_allowed' });
    expect(res.headers.get('allow')).toBe('POST');
  });

  it('answers with Cache-Control: no-store', async () => {
    expect((await loginCall('Abel', '1111')).headers.get('cache-control')).toBe('no-store');
  });
});

describe('net.js (the legacy mock backend that grants admin to anyone)', () => {
  it('is not served anywhere under public/ and no served page references it', () => {
    const publicDir = path.join(process.cwd(), 'public');
    if (!existsSync(publicDir)) return; // legacy pages arrive in phase 3
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((f) => {
        const p = path.join(dir, f);
        return statSync(p).isDirectory() ? walk(p) : [p];
      });
    const files = walk(publicDir);
    expect(files.filter((f) => path.basename(f) === 'net.js')).toEqual([]);
    const referencing = files.filter((f) => /\.(html|js)$/.test(f) && /net\.js/.test(readFileSync(f, 'utf8')));
    expect(referencing).toEqual([]);
  });
});
