/** The client side of the live stream, with a fake `EventSource` (PORT_PLAN.md 22.2). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveConnection, RECONNECT_JITTER_MS, RECONNECT_MAX_MS, RECONNECT_MS, STALE_MS, type LiveSource } from '../../src/lib/live/connection';

class FakeSource implements LiveSource {
  static all: FakeSource[] = [];
  onerror: (() => void) | null = null;
  closed = false;
  private listeners = new Map<string, (e: { data?: unknown }) => void>();
  constructor(readonly url: string) {
    FakeSource.all.push(this);
  }
  addEventListener(type: string, listener: (e: { data?: unknown }) => void) {
    this.listeners.set(type, listener);
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: object = {}) {
    this.listeners.get(type)?.({ data: JSON.stringify(data) });
  }
}

const source = () => FakeSource.all.at(-1)!;

beforeEach(() => {
  vi.useFakeTimers();
  FakeSource.all = [];
});
afterEach(() => vi.useRealTimers());

function setup(random = 0) {
  const signedOut = vi.fn();
  const connection = createLiveConnection({ topics: ['orders', 'menu'], onSignedOut: signedOut, createSource: (url) => new FakeSource(url), random: () => random });
  const orders = vi.fn();
  const menu = vi.fn();
  connection.subscribe(['orders'], orders);
  connection.subscribe(['menu'], menu);
  connection.start();
  return { connection, orders, menu, signedOut };
}

describe('createLiveConnection', () => {
  it('opens one source for its topics and is live only from the first versions event', () => {
    const { connection } = setup();
    expect(FakeSource.all).toHaveLength(1);
    expect(source().url).toBe('/api/v1/live?topics=orders,menu');
    expect(connection.status()).toBe('connecting');
    const statuses: string[] = [];
    connection.onStatus(() => statuses.push(connection.status()));
    source().emit('versions', { orders: 1, menu: 1 });
    expect(statuses).toEqual(['live']);
    connection.stop();
    expect(source().closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tells a subscriber only when its topic has a number it has not seen', () => {
    const { connection, orders, menu } = setup();
    source().emit('versions', { orders: 1, menu: 1 });
    expect([orders.mock.calls.length, menu.mock.calls.length]).toEqual([1, 1]);
    source().emit('versions', { orders: 2, menu: 1 });
    expect([orders.mock.calls.length, menu.mock.calls.length]).toEqual([2, 1]);
    expect(orders).toHaveBeenLastCalledWith({ orders: 2, menu: 1 });
    connection.stop();
  });

  it('after a drop, reconnects with jitter and reads again only what moved meanwhile', async () => {
    const { connection, orders, menu } = setup(0.5);
    source().emit('versions', { orders: 1, menu: 1 });
    source().onerror!();
    expect(connection.status()).toBe('down');
    expect(source().closed).toBe(true);
    await vi.advanceTimersByTimeAsync(RECONNECT_MS + RECONNECT_JITTER_MS / 2 - 1);
    expect(FakeSource.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeSource.all).toHaveLength(2);
    expect(connection.status()).toBe('down');
    source().emit('versions', { orders: 4, menu: 1 });
    expect(connection.status()).toBe('live');
    expect([orders.mock.calls.length, menu.mock.calls.length]).toEqual([2, 1]);
    connection.stop();
  });

  it('waits longer each time it fails, up to the limit, and starts over after a good connection', async () => {
    const { connection } = setup();
    const waits: number[] = [];
    for (let i = 0; i < 6; i++) {
      const before = FakeSource.all.length;
      source().onerror!();
      const at = Date.now();
      await vi.advanceTimersToNextTimerAsync();
      expect(FakeSource.all).toHaveLength(before + 1);
      waits.push(Date.now() - at);
    }
    expect(waits).toEqual([3000, 6000, 12_000, 24_000, RECONNECT_MAX_MS, RECONNECT_MAX_MS]);
    source().emit('versions', { orders: 1 });
    source().onerror!();
    const at = Date.now();
    await vi.advanceTimersToNextTimerAsync();
    expect(Date.now() - at).toBe(RECONNECT_MS);
    connection.stop();
  });

  it('gives up a stream that goes silent, and keeps one that pings', async () => {
    const { connection } = setup();
    source().emit('versions', { orders: 1 });
    for (let i = 0; i < 8; i++) {
      await vi.advanceTimersByTimeAsync(15_000);
      source().emit('ping');
    }
    expect(connection.status()).toBe('live');
    await vi.advanceTimersByTimeAsync(STALE_MS);
    expect(connection.status()).toBe('down');
    expect(FakeSource.all[0]!.closed).toBe(true);
    connection.stop();
  });

  it('closes for good on signed_out', async () => {
    const { connection, signedOut } = setup();
    source().emit('versions', { orders: 1 });
    source().emit('signed_out');
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(source().closed).toBe(true);
    expect(connection.status()).toBe('down');
    connection.wake();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(FakeSource.all).toHaveLength(1);
  });

  it('on wake, leaves a healthy stream alone, replaces a stale one and does not wait for the retry timer', () => {
    const { connection } = setup();
    source().emit('versions', { orders: 1 });
    connection.wake();
    expect(FakeSource.all).toHaveLength(1);
    vi.setSystemTime(Date.now() + STALE_MS); // the device slept: time passed, no timer ran
    connection.wake();
    expect(connection.status()).toBe('down');
    expect(FakeSource.all).toHaveLength(2);
    connection.drop();
    expect(source().closed).toBe(true);
    connection.wake();
    expect(FakeSource.all).toHaveLength(3);
    connection.stop();
  });

  it('can be started again after stop, and stays down where EventSource cannot be made', () => {
    const { connection } = setup();
    connection.stop();
    connection.start();
    expect(FakeSource.all).toHaveLength(2);
    connection.stop();
    const none = createLiveConnection({
      topics: ['orders'],
      onSignedOut: () => undefined,
      createSource: () => {
        throw new ReferenceError('EventSource is not defined');
      },
    });
    none.start();
    expect(none.status()).toBe('down');
    none.stop();
  });
});
