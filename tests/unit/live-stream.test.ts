/** The stream builder: what it sends and when, the session re-check and the limits (PORT_PLAN.md 22.2). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { sessions, staff, type StaffRole } from '../../src/db/schema';
import { createSession, hashToken } from '../../src/server/auth/sessions';
import { getHub, MAX_STREAMS, MAX_STREAMS_PER_SESSION } from '../../src/server/live/hub';
import { allowedTopics, openLiveStream } from '../../src/server/live/stream';
import { createTestApp, type TestApp } from '../helpers/app';
import { addRequest, setSetting } from '../helpers/seed';
import { readSse, type SseReader } from '../helpers/sse';

let app: TestApp;
let open: SseReader[];

beforeEach(() => {
  vi.useFakeTimers();
  app = createTestApp();
  open = [];
});
afterEach(async () => {
  for (const r of open) await r.cancel();
  app.cleanup();
  vi.useRealTimers();
});

/** Let time pass on the timers and on the app's clock together. */
async function pass(ms: number): Promise<void> {
  app.advance(ms / 1000);
  await vi.advanceTimersByTimeAsync(ms);
}

function signIn(name: string, role: StaffRole = 'cashier') {
  const id = app.addStaff({ name, role });
  const token = createSession(app, { id, name, role }, { ip: null, userAgent: null });
  return { id, token, sessionId: hashToken(token), role };
}

type Who = ReturnType<typeof signIn>;

function connect(who: Who, topics = allowedTopics(who.role, null), signal = new AbortController().signal) {
  const stream = openLiveStream({ app, token: who.token, sessionId: who.sessionId, role: who.role, topics, signal });
  if (!stream) return null;
  const reader = readSse(stream);
  open.push(reader);
  return reader;
}

const lastSeen = (who: Who) => app.db.select().from(sessions).where(eq(sessions.id, who.sessionId)).get()?.lastSeenAt;

describe('allowedTopics', () => {
  it('gives the kitchen orders, menu and staff only', () => {
    expect(allowedTopics('kitchen', null)).toEqual(['orders', 'menu', 'staff']);
    expect(allowedTopics('kitchen', 'requests,settings,orders')).toEqual(['orders']);
    expect(allowedTopics('cashier', 'requests,nonsense,orders')).toEqual(['orders', 'requests']);
    expect(allowedTopics('waitress', null)).toEqual(['orders', 'requests', 'menu', 'staff', 'settings']);
  });
});

describe('openLiveStream', () => {
  it('starts with the retry delay and the current versions of the subscribed topics', async () => {
    const reader = connect(signIn('Elias'), ['orders', 'requests'])!;
    await pass(0);
    expect(reader.raw[0]).toBe('retry: 3000');
    expect(reader.take()).toEqual([{ event: 'versions', data: { orders: 0, requests: 0 } }]);
  });

  it('sends the versions again within 250 ms of a change to a subscribed topic, and not for another', async () => {
    const reader = connect(signIn('Elias'), ['requests'])!;
    await pass(0);
    reader.take();
    setSetting(app, 'x', '1');
    await pass(250);
    expect(reader.take()).toEqual([]);
    addRequest(app, 'bill', '4');
    await pass(250);
    expect(reader.take()).toEqual([{ event: 'versions', data: { requests: 1 } }]);
  });

  it('sends a comment and a ping every 15 seconds and keeps the session alive past the idle limit', async () => {
    const who = signIn('Elias');
    const reader = connect(who)!;
    await pass(0);
    reader.take();
    const before = lastSeen(who)!;
    for (let i = 0; i < 60; i++) await pass(15_000); // 15 minutes against a 5 minute limit
    expect(reader.raw.filter((b) => b === ': heartbeat')).toHaveLength(60);
    expect(reader.take().every((e) => e.event === 'ping')).toBe(true);
    expect(reader.closed).toBe(false);
    expect(Date.parse(lastSeen(who)!)).toBeGreaterThan(Date.parse(before));
  });

  it('says signed_out and closes at the next heartbeat after the session is deleted elsewhere', async () => {
    const who = signIn('Elias');
    const reader = connect(who)!;
    await pass(0);
    reader.take();
    app.db.delete(sessions).where(eq(sessions.id, who.sessionId)).run();
    await pass(15_000);
    expect(reader.take()).toEqual([{ event: 'signed_out', data: {} }]);
    expect(reader.closed).toBe(true);
    expect(getHub(app).size).toBe(0);
    expect(getHub(app).watcher.running).toBe(false);
  });

  it('says signed_out as soon as the account is deactivated, whatever it subscribed to', async () => {
    const who = signIn('Netsi', 'waitress');
    const reader = connect(who, ['orders'])!;
    await pass(0);
    reader.take();
    app.db.update(staff).set({ active: false }).where(eq(staff.id, who.id)).run();
    await pass(250);
    expect(reader.take()).toEqual([{ event: 'signed_out', data: {} }]);
    expect(reader.closed).toBe(true);
  });

  it('closes without signed_out when the role changed, so the screen reconnects with the new topics', async () => {
    const who = signIn('Elias');
    const reader = connect(who)!;
    await pass(0);
    reader.take();
    app.db.update(staff).set({ role: 'waitress' }).where(eq(staff.id, who.id)).run();
    await pass(250);
    expect(reader.take()).toEqual([]);
    expect(reader.closed).toBe(true);
  });

  it('cleans up on abort and on cancel, and the watcher stops', async () => {
    const who = signIn('Elias');
    const ctrl = new AbortController();
    const a = connect(who, ['orders'], ctrl.signal)!;
    const b = connect(who)!;
    expect(getHub(app).size).toBe(2);
    ctrl.abort();
    await pass(0);
    expect(a.closed).toBe(true);
    expect(getHub(app).size).toBe(1);
    await b.cancel();
    expect(getHub(app).size).toBe(0);
    expect(getHub(app).watcher.running).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('holds nothing for a client that left before the stream started', async () => {
    const reader = connect(signIn('Elias'), ['orders'], AbortSignal.abort())!;
    await pass(0);
    expect(reader.closed).toBe(true);
    expect(getHub(app).size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it(`allows ${MAX_STREAMS_PER_SESSION} streams per session and frees a place when one closes`, async () => {
    const who = signIn('Elias');
    const mine = Array.from({ length: MAX_STREAMS_PER_SESSION }, () => connect(who)!);
    expect(connect(who)).toBeNull();
    expect(connect(signIn('Abel'))).not.toBeNull();
    await mine[0]!.cancel();
    expect(connect(who)).not.toBeNull();
  });

  it(`allows ${MAX_STREAMS} streams per process`, () => {
    const people = Array.from({ length: MAX_STREAMS / MAX_STREAMS_PER_SESSION }, (_, i) => signIn(`P${i}`));
    for (const who of people) for (let i = 0; i < MAX_STREAMS_PER_SESSION; i++) expect(connect(who)).not.toBeNull();
    expect(connect(signIn('One more'))).toBeNull();
  });

  it('closes every stream on shutdown without saying signed_out, and opens no more', async () => {
    const who = signIn('Elias');
    const reader = connect(who)!;
    await pass(0);
    reader.take();
    getHub(app).shutdown();
    await pass(0);
    expect(reader.closed).toBe(true);
    expect(reader.take()).toEqual([]);
    expect(connect(who)).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
