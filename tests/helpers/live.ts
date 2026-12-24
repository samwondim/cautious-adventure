/**
 * Live updates under test: the intervals of the watcher and the heartbeat are faked, the database is not. Time passes
 * in watcher-sized steps, and after each the reads it started are allowed to finish.
 */
import { vi } from 'vitest';
import { getHub } from '../../src/server/live/hub';
import { WATCH_INTERVAL_MS } from '../../src/server/live/watcher';
import type { TestApp } from './app';

/** Only the intervals: the database driver needs its own timers to keep working. */
export const useFakeIntervals = () => vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });

/** Let `ms` pass on the intervals; `advanceClock` moves the app's clock along with them. */
export async function passTime(app: TestApp, ms: number, { advanceClock = false } = {}): Promise<void> {
  const hub = getHub(app);
  await hub.settled();
  let left = ms;
  do {
    const step = Math.min(left, WATCH_INTERVAL_MS);
    if (advanceClock) app.advance(step / 1000);
    await vi.advanceTimersByTimeAsync(step);
    await hub.settled();
    left -= step;
  } while (left > 0);
}
