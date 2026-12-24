/** `GET /api/v1/live` through the route handler (PORT_PLAN.md 22.2 and 22.4 step 3). */
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessions } from '../../src/db/schema';
import { getHub, MAX_STREAMS_PER_SESSION } from '../../src/server/live/hub';
import { createTestApp, type TestApp } from '../helpers/app';
import { passTime, useFakeIntervals } from '../helpers/live';
import { addAndLogin, post as legacyPost, type Person } from '../helpers/people';
import { addCategory, addMenuItem, addRequest, setSetting } from '../helpers/seed';
import { readSse, type SseReader } from '../helpers/sse';
import { v1, v1Post_ as post, v1Raw } from '../helpers/v1';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, kitchen: Person;
let open: SseReader[];

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'Boss', 'admin', '9999');
  cashier = await addAndLogin(app, 'Elias', 'cashier', '1111');
  netsi = await addAndLogin(app, 'Netsi', 'waitress', '2222');
  kitchen = await addAndLogin(app, 'Kitchen', 'kitchen', '3333');
  open = [];
  useFakeIntervals();
});
afterEach(async () => {
  for (const r of open) await r.cancel();
  vi.useRealTimers();
  await app.cleanup();
});

const tick = () => passTime(app, 250);

async function connect(who: Person, query?: string, signal?: AbortSignal) {
  const res = await v1Raw('GET', 'live', who, { query, signal });
  expect(res.status).toBe(200);
  const reader = readSse(res.body!);
  open.push(reader);
  await passTime(app, 0);
  return { res, reader };
}

const versionsOf = (reader: SseReader) => reader.take().filter((e) => e.event === 'versions').map((e) => e.data as Record<string, number>);

describe('GET /api/v1/live', () => {
  it('answers 401 without a session or with a dead one, before any stream', async () => {
    for (const who of [null, { id: 0, cookie: `origin_session=${'a'.repeat(43)}` }]) {
      const res = await v1('GET', 'live', who);
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('not_authenticated');
    }
    expect(getHub(app).size).toBe(0);
  });

  it('sends the headers that keep it unbuffered and uncompressed, then every subscribed version', async () => {
    const { res, reader } = await connect(cashier, 'topics=orders,requests');
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-cache, no-transform');
    expect(res.headers.get('x-accel-buffering')).toBe('no');
    expect(reader.raw[0]).toBe('retry: 3000');
    const [first] = versionsOf(reader);
    expect(Object.keys(first!)).toEqual(['orders', 'requests']);
  });

  it('sends an event to every screen after a write through the API', async () => {
    await addCategory(app, 'Chaofan', 0, true);
    const rice = await addMenuItem(app, { name: 'Fried Rice', category: 'Chaofan', kdsEnabled: true });
    const screens = [await connect(cashier), await connect(admin), await connect(kitchen, 'topics=orders,menu,staff')];
    const before = screens.map((s) => versionsOf(s.reader)[0]!.orders!);
    const made = await post('orders', cashier, { table_no: '4', items: [{ menu_item_id: rice, quantity: 1 }], waiter_id: netsi.id });
    expect(made.body.ok).toBe(true);
    await tick();
    screens.forEach((s, i) => expect(versionsOf(s.reader)[0]!.orders).toBeGreaterThan(before[i]!));
  });

  it('hears a write made by the legacy endpoints and one made straight in the database', async () => {
    const { reader } = await connect(cashier, 'topics=requests');
    reader.take();
    const id = await addRequest(app, 'bill', '7');
    await tick();
    expect(versionsOf(reader)).toEqual([{ requests: 1 }]);
    expect((await legacyPost('clear_request', cashier, { id })).body.ok).toBe(true);
    await tick();
    expect(versionsOf(reader)).toEqual([{ requests: 2 }]);
  });

  it('never gives the kitchen account requests or settings', async () => {
    const { reader } = await connect(kitchen, 'topics=orders,requests,settings');
    expect(versionsOf(reader)).toEqual([{ orders: 0 }]);
    await addRequest(app, 'bill', '7');
    await tick();
    expect(reader.take()).toEqual([]);
    const all = await connect(kitchen);
    expect(Object.keys(versionsOf(all.reader)[0]!)).toEqual(['orders', 'menu', 'staff']);
  });

  it('says signed_out when an admin deactivates the waitress, and closes', async () => {
    const { reader } = await connect(netsi);
    reader.take();
    const res = await legacyPost('staff_manage', admin, { action: 'set_active', id: netsi.id, active: 0 });
    expect(res.body.ok).toBe(true);
    await tick();
    expect(reader.take()).toEqual([{ event: 'signed_out', data: {} }]);
    expect(reader.closed).toBe(true);
    expect((await v1('GET', 'live', netsi)).status).toBe(401);
  });

  it('says signed_out within a heartbeat after signing out elsewhere', async () => {
    const { reader } = await connect(cashier);
    reader.take();
    expect((await legacyPost('logout', cashier, {})).body.ok).toBe(true);
    await passTime(app, 15_000);
    expect(reader.take()).toEqual([{ event: 'signed_out', data: {} }]);
    expect(await app.db.select().from(sessions).where(eq(sessions.staffId, cashier.id)).orderBy(sessions.id)).toEqual([]);
  });

  it(`answers 429 past ${MAX_STREAMS_PER_SESSION} streams of one session, and serves again once one is gone`, async () => {
    const leaving = new AbortController();
    await connect(cashier, undefined, leaving.signal);
    for (let i = 1; i < MAX_STREAMS_PER_SESSION; i++) await connect(cashier);
    const refused = await v1('GET', 'live', cashier);
    expect(refused.status).toBe(429);
    expect(refused.body.error).toBe('too_many_streams');
    await connect(admin);
    leaving.abort();
    await connect(cashier);
  });

  it('answers 503 and closes the connection once the server is stopping', async () => {
    getHub(app).shutdown();
    const res = await v1('GET', 'live', cashier);
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('server_stopping');
    expect(res.headers.get('connection')).toBe('close');
  });

  it('is read only', async () => {
    expect((await v1('POST', 'live', cashier)).status).toBe(405);
  });
});

describe('POST /api/v1/live/ping', () => {
  const lastSeen = async (who: Person) => (await app.db.select().from(sessions).where(eq(sessions.staffId, who.id)).orderBy(sessions.id))[0]?.lastSeenAt;

  it('answers the idle limit of the role, the kitchen included', async () => {
    expect((await post('live/ping', cashier)).body).toEqual({ ok: true, idle_seconds: 300 });
    expect((await post('live/ping', netsi)).body).toEqual({ ok: true, idle_seconds: 300 });
    expect((await post('live/ping', kitchen)).body).toEqual({ ok: true, idle_seconds: 12 * 60 * 60 });
    await setSetting(app, 'session_limit_seconds', '120');
    expect((await post('live/ping', cashier)).body.idle_seconds).toBe(120);
  });

  it('refreshes the session, so a screen that pings stays signed in past the idle limit', async () => {
    for (let i = 0; i < 15; i++) {
      app.advance(60);
      expect((await post('live/ping', cashier)).body.ok).toBe(true);
    }
    expect(Date.parse((await lastSeen(cashier))!)).toBe(app.now().getTime());
  });

  it('answers 401 once the session is gone, and without one', async () => {
    app.advance(301);
    expect((await post('live/ping', cashier)).status).toBe(401);
    expect((await post('live/ping', null)).status).toBe(401);
  });

  it('needs the same origin', async () => {
    const res = await v1('POST', 'live/ping', cashier, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('bad_origin');
  });
});

describe('the versions of the followed reads (23.8)', () => {
  it('answers the numbers of the topics the read reflects, and newer ones after a write', async () => {
    const orders = (await v1('GET', 'orders', cashier)).body.versions;
    expect(Object.keys(orders).sort()).toEqual(['orders', 'settings']);
    const before = (await v1('GET', 'requests', cashier)).body.versions;
    expect(before).toEqual({ requests: expect.any(Number) });
    await addRequest(app, 'waiter', '12');
    const after = (await v1('GET', 'requests', cashier)).body;
    expect(after.requests).toHaveLength(1);
    expect(after.versions.requests).toBeGreaterThan(before.requests);
    expect((await v1('GET', 'orders', cashier)).body.versions).toEqual(orders);
  });

  it('gives the kitchen only its own topics, and reads that no screen follows none', async () => {
    expect(Object.keys((await v1('GET', 'kds/orders', kitchen)).body.versions).sort()).toEqual(['menu', 'orders']);
    expect((await v1('GET', 'config', cashier)).body.versions).toBeUndefined();
  });

  it('matches the stream, so a screen that read just before connecting has nothing to read again', async () => {
    const read = (await v1('GET', 'menu', cashier)).body.versions;
    const { reader } = await connect(cashier, 'topics=menu');
    expect(versionsOf(reader)).toEqual([read]);
  });
});
