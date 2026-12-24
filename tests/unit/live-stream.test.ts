/** The stream builder: what it sends and when, the session re-check and the limits (PORT_PLAN.md 22.2). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { sessions, staff, type StaffRole } from '../../src/db/schema';
import { authenticateToken, createSession, hashToken } from '../../src/server/auth/sessions';
import { getHub, MAX_STREAMS, MAX_STREAMS_PER_SESSION } from '../../src/server/live/hub';
import { allowedTopics, openLiveStream } from '../../src/server/live/stream';
import { createTestApp, type TestApp } from '../helpers/app';
import { passTime, useFakeIntervals } from '../helpers/live';
import { addRequest, setSetting } from '../helpers/seed';
import { readSse, type SseReader } from '../helpers/sse';

let app: TestApp;
let open: SseReader[];

beforeEach(async () => {
  useFakeIntervals();
  app = await createTestApp();
  open = [];
});
afterEach(async () => {
  for (const r of open) await r.cancel();
  await app.cleanup();
  vi.useRealTimers();
});

/** Let time pass on the timers and on the app's clock together. */
const pass = (ms: number): Promise<void> => passTime(app, ms, { advanceClock: true });

async function signIn(name: string, role: StaffRole = 'cashier') {
  const id = await app.addStaff({ name, role });
  const token = await createSession(app, { id, name, role }, { ip: null, userAgent: null });
  return { id, token, sessionId: hashToken(token), role };
}

type Who = Awaited<ReturnType<typeof signIn>>;

function connect(who: Who, topics = allowedTopics(who.role, null), signal = new AbortController().signal) {
  const stream = openLiveStream({ app, token: who.token, sessionId: who.sessionId, role: who.role, topics, signal });
  if (!stream) return null;
  const reader = readSse(stream);
  open.push(reader);
  return reader;
}

const lastSeen = async (who: Who) => (await app.db.select().from(sessions).where(eq(sessions.id, who.sessionId)))[0]?.lastSeenAt;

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
    const reader = (connect(await signIn('Elias'), ['orders', 'requests']))!;
    await pass(0);
    expect(reader.raw[0]).toBe('retry: 3000');
    expect(reader.take()).toEqual([{ event: 'versions', data: { orders: 0, requests: 0 } }]);
  });

  it('sends the versions again within 250 ms of a change to a subscribed topic, and not for another', async () => {
    const reader = (connect(await signIn('Elias'), ['requests']))!;
    await pass(0);
    reader.take();
    await setSetting(app, 'x', '1');
    await pass(250);
    expect(reader.take()).toEqual([]);
    await addRequest(app, 'bill', '4');
    await pass(250);
    expect(reader.take()).toEqual([{ event: 'versions', data: { requests: 1 } }]);
  });

  it('sends a comment and a ping every 15 seconds, and checks the session without refreshing it', async () => {
    const who = await signIn('Elias');
    const reader = (connect(who))!;
    await pass(0);
    reader.take();
    const before = (await lastSeen(who))!;
    for (let i = 0; i < 4; i++) await pass(15_000);
    expect(reader.raw.filter((b) => b === ': heartbeat')).toHaveLength(4);
    expect(reader.take().every((e) => e.event === 'ping')).toBe(true);
    expect(await lastSeen(who)).toBe(before);
  });

  it('signs a screen out at the idle limit when nothing but the heartbeat is heard from it (22.6)', async () => {
    const who = await signIn('Elias');
    const reader = (connect(who))!;
    await pass(0);
    reader.take();
    for (let i = 0; i < 20; i++) await pass(15_000); // 5 minutes: the limit itself still holds
    expect(reader.closed).toBe(false);
    await pass(15_000);
    expect(reader.take().at(-1)).toEqual({ event: 'signed_out', data: {} });
    expect(reader.closed).toBe(true);
    expect(await lastSeen(who)).toBeUndefined();
  });

  it('stays open past the idle limit while the screen keeps pinging', async () => {
    const who = await signIn('Elias');
    const reader = (connect(who))!;
    await pass(0);
    reader.take();
    for (let i = 0; i < 60; i++) {
      await pass(15_000); // 15 minutes against a 5 minute limit
      if (i % 4 === 3) expect(await authenticateToken(app, who.token)).not.toBeNull(); // what `POST live/ping` does each minute
    }
    expect(reader.take().every((e) => e.event === 'ping')).toBe(true);
    expect(reader.closed).toBe(false);
  });

  it('says signed_out and closes at the next heartbeat after the session is deleted elsewhere', async () => {
    const who = await signIn('Elias');
    const reader = (connect(who))!;
    await pass(0);
    reader.take();
    await app.db.delete(sessions).where(eq(sessions.id, who.sessionId));
    await pass(15_000);
    expect(reader.take()).toEqual([{ event: 'signed_out', data: {} }]);
    expect(reader.closed).toBe(true);
    expect(getHub(app).size).toBe(0);
    expect(getHub(app).watcher.running).toBe(false);
  });

  it('says signed_out as soon as the account is deactivated, whatever it subscribed to', async () => {
    const who = await signIn('Netsi', 'waitress');
    const reader = (connect(who, ['orders']))!;
    await pass(0);
    reader.take();
    await app.db.update(staff).set({ active: false }).where(eq(staff.id, who.id));
    await pass(250);
    expect(reader.take()).toEqual([{ event: 'signed_out', data: {} }]);
    expect(reader.closed).toBe(true);
  });

  it('closes without signed_out when the role changed, so the screen reconnects with the new topics', async () => {
    const who = await signIn('Elias');
    const reader = (connect(who))!;
    await pass(0);
    reader.take();
    await app.db.update(staff).set({ role: 'waitress' }).where(eq(staff.id, who.id));
    await pass(250);
    expect(reader.take()).toEqual([]);
    expect(reader.closed).toBe(true);
  });

  it('cleans up on abort and on cancel, and the watcher stops', async () => {
    const who = await signIn('Elias');
    const ctrl = new AbortController();
    const a = (connect(who, ['orders'], ctrl.signal))!;
    const b = (connect(who))!;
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
    const reader = (connect(await signIn('Elias'), ['orders'], AbortSignal.abort()))!;
    await pass(0);
    expect(reader.closed).toBe(true);
    expect(getHub(app).size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it(`allows ${MAX_STREAMS_PER_SESSION} streams per session and frees a place when one closes`, async () => {
    const who = await signIn('Elias');
    const mine = Array.from({ length: MAX_STREAMS_PER_SESSION }, () => connect(who)!);
    expect(connect(who)).toBeNull();
    expect(connect(await signIn('Abel'))).not.toBeNull();
    await mine[0]!.cancel();
    expect(connect(who)).not.toBeNull();
  });

  it(`allows ${MAX_STREAMS} streams per process`, async () => {
    const people: Who[] = [];
    for (let i = 0; i < MAX_STREAMS / MAX_STREAMS_PER_SESSION; i++) people.push(await signIn(`P${i}`));
    for (const who of people) for (let i = 0; i < MAX_STREAMS_PER_SESSION; i++) expect(connect(who)).not.toBeNull();
    expect(connect(await signIn('One more'))).toBeNull();
  });

  it('closes every stream on shutdown without saying signed_out, and opens no more', async () => {
    const who = await signIn('Elias');
    const reader = (connect(who))!;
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
