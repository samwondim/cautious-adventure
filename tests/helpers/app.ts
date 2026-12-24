import bcrypt from 'bcryptjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Db } from '../../src/db/client';
import { settings, staff, type StaffRole } from '../../src/db/schema';
import { configFromEnv, setAppContext, type AppConfig, type AppContext } from '../../src/server/context';
import { createTestSchema } from './database';
import { POST as legacyPost, GET as legacyGet } from '../../app/api/legacy/[name]/route';

export const ORIGIN = 'http://localhost:3000';
export const T0 = new Date('2026-12-21T08:00:00.000Z');

export interface TestApp extends AppContext {
  clock: { current: Date };
  advance(seconds: number): void;
  /** Insert a staff member; the PIN is hashed with bcrypt cost 4. */
  addStaff(input: { name: string; pin?: string | null; role?: StaffRole; active?: boolean; deleted?: boolean; hash?: string }): Promise<number>;
  cleanup(): Promise<void>;
}

export async function createTestApp(config: Partial<AppConfig> = {}): Promise<TestApp> {
  const dir = mkdtempSync(path.join(tmpdir(), 'origin-auth-'));
  const schema = await createTestSchema();
  const db: Db = schema.db;
  await db.insert(settings).values({ key: 'session_limit_seconds', value: '300' });
  const clock = { current: new Date(T0) };
  const app: TestApp = {
    db,
    now: () => new Date(clock.current),
    // Uploads go to a folder inside the temporary test directory, never to the real `storage/`.
    config: { ...configFromEnv({}), trustProxy: true, storageDir: path.join(dir, 'storage'), ...config },
    clock,
    advance(seconds) {
      clock.current = new Date(clock.current.getTime() + seconds * 1000);
    },
    async addStaff({ name, pin = '1234', role = 'cashier', active = true, deleted = false, hash }) {
      const [row] = await db
        .insert(staff)
        .values({
          name,
          role,
          active,
          pinHash: hash ?? (pin === null ? null : bcrypt.hashSync(pin, 4)),
          deletedAt: deleted ? T0.toISOString() : null,
        })
        .returning({ id: staff.id });
      return row!.id;
    },
    async cleanup() {
      setAppContext(null);
      await schema.drop();
      rmSync(dir, { recursive: true, force: true });
    },
  };
  setAppContext(app);
  return app;
}

interface CallOptions {
  method?: 'GET' | 'POST';
  body?: unknown;
  cookie?: string | null;
  origin?: string | null;
  referer?: string;
  ip?: string;
  headers?: Record<string, string>;
  /** Query string without the `?`, for example `id=3`. */
  query?: string;
}

export function legacyRequest(name: string, opts: CallOptions = {}): Request {
  const headers = new Headers({ host: 'localhost:3000', 'content-type': 'application/json', 'user-agent': 'vitest-agent', ...opts.headers });
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.set('origin', origin);
  if (opts.referer) headers.set('referer', opts.referer);
  if (opts.cookie) headers.set('cookie', opts.cookie);
  if (opts.ip) headers.set('x-forwarded-for', opts.ip);
  const method = opts.method ?? 'POST';
  return new Request(`${ORIGIN}/api/legacy/${name}${opts.query ? `?${opts.query}` : ''}`, {
    method,
    headers,
    body: method === 'GET' ? undefined : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body ?? {}),
  });
}

export interface LegacyResult {
  status: number;
  body: Record<string, unknown>;
  setCookie: string | null;
  headers: Headers;
}

/** Call the route handler function directly, as Next would. */
export async function callLegacy(name: string, opts: CallOptions = {}): Promise<LegacyResult> {
  const req = legacyRequest(name, opts);
  const handler = (opts.method ?? 'POST') === 'GET' ? legacyGet : legacyPost;
  const res = await handler(req, { params: Promise.resolve({ name }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, setCookie: res.headers.get('set-cookie'), headers: res.headers };
}

/** Like `callLegacy`, but returns the raw Response (images, streams). */
export async function callLegacyRaw(name: string, opts: CallOptions = {}): Promise<Response> {
  const req = legacyRequest(name, opts);
  const handler = (opts.method ?? 'POST') === 'GET' ? legacyGet : legacyPost;
  return handler(req, { params: Promise.resolve({ name }) });
}

export const loginCall = (username: string, pin: string, opts: CallOptions = {}) =>
  callLegacy('login', { ...opts, body: { username, pin } });

/** `name=value` part of a Set-Cookie header, ready to send back in `Cookie`. */
export function cookieFrom(setCookie: string | null): string {
  if (!setCookie) throw new Error('no Set-Cookie header');
  return setCookie.split(';')[0]!;
}

/** POST a multipart form (receipt and menu photos). */
export async function callLegacyForm(name: string, form: FormData, opts: { cookie?: string | null; origin?: string | null } = {}): Promise<LegacyResult> {
  const headers = new Headers({ host: 'localhost:3000', 'user-agent': 'vitest-agent' });
  const origin = opts.origin === undefined ? ORIGIN : opts.origin;
  if (origin) headers.set('origin', origin);
  if (opts.cookie) headers.set('cookie', opts.cookie);
  const req = new Request(`${ORIGIN}/api/legacy/${name}`, { method: 'POST', headers, body: form });
  const res = await legacyPost(req, { params: Promise.resolve({ name }) });
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, setCookie: res.headers.get('set-cookie'), headers: res.headers };
}
