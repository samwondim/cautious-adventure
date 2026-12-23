/** The screen's "still here" ping (PORT_PLAN.md 22.6). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createKeepAlive, PING_MAX_MS, PING_MIN_MS, pingInterval } from '../../src/lib/live/keepalive';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

function setup(answer: () => { ok: boolean; idle_seconds?: unknown } = () => ({ ok: true, idle_seconds: 300 })) {
  const ping = vi.fn(async () => answer());
  const keepAlive = createKeepAlive({ ping });
  return { ping, keepAlive };
}

describe('pingInterval', () => {
  it('is a quarter of the idle limit, from five seconds to a minute', () => {
    expect(pingInterval(300)).toBe(PING_MAX_MS);
    expect(pingInterval(12 * 60 * 60)).toBe(PING_MAX_MS);
    expect(pingInterval(120)).toBe(30_000);
    expect(pingInterval(8)).toBe(PING_MIN_MS);
  });
});

describe('createKeepAlive', () => {
  it('pings once a minute, not at start, and stops when stopped', async () => {
    const { ping, keepAlive } = setup();
    keepAlive.start();
    await vi.advanceTimersByTimeAsync(PING_MAX_MS - 1);
    expect(ping).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(ping).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * PING_MAX_MS);
    expect(ping).toHaveBeenCalledTimes(11);
    keepAlive.stop();
    await vi.advanceTimersByTimeAsync(10 * PING_MAX_MS);
    expect(ping).toHaveBeenCalledTimes(11);
  });

  it('pings more often once it hears of a short idle limit', async () => {
    const { ping, keepAlive } = setup(() => ({ ok: true, idle_seconds: 60 }));
    keepAlive.start();
    await vi.advanceTimersByTimeAsync(PING_MAX_MS);
    expect(ping).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ping).toHaveBeenCalledTimes(5);
  });

  it('keeps pinging through failures and ignores an answer without a limit', async () => {
    let n = 0;
    const { ping, keepAlive } = setup(() => (n++ % 2 ? { ok: false } : { ok: true, idle_seconds: 'soon' }));
    keepAlive.start();
    await vi.advanceTimersByTimeAsync(5 * PING_MAX_MS);
    expect(ping).toHaveBeenCalledTimes(5);
  });

  it('keeps pinging when the ping itself throws', async () => {
    const ping = vi.fn(async () => {
      throw new Error('offline');
    });
    const keepAlive = createKeepAlive({ ping });
    keepAlive.start();
    await vi.advanceTimersByTimeAsync(3 * PING_MAX_MS);
    expect(ping).toHaveBeenCalledTimes(3);
  });

  it('pings on wake only when a ping is due, as after a device slept with its timers stopped', async () => {
    const { ping, keepAlive } = setup();
    keepAlive.start();
    keepAlive.wake();
    expect(ping).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + 2 * PING_MAX_MS); // the clock moved, the timers did not
    keepAlive.wake();
    expect(ping).toHaveBeenCalledTimes(1);
    keepAlive.wake(); // in flight
    await vi.advanceTimersByTimeAsync(0);
    keepAlive.wake(); // just pinged
    expect(ping).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(PING_MAX_MS);
    expect(ping).toHaveBeenCalledTimes(2);
  });

  it('does nothing before start or after stop', async () => {
    const { ping, keepAlive } = setup();
    keepAlive.wake();
    keepAlive.start();
    keepAlive.stop();
    vi.setSystemTime(Date.now() + 2 * PING_MAX_MS);
    keepAlive.wake();
    await vi.advanceTimersByTimeAsync(3 * PING_MAX_MS);
    expect(ping).not.toHaveBeenCalled();
  });
});
