import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPoller } from '../../src/lib/api/poller';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function setup(extra: { paused?: () => boolean; visible?: { current: boolean } } = {}) {
  let n = 0;
  const results: number[] = [];
  const fetch = vi.fn(async () => ++n);
  const poller = createPoller({ fetch, onResult: (r: number) => results.push(r), intervalMs: 3000, paused: extra.paused, isVisible: () => extra.visible?.current ?? true });
  return { poller, fetch, results };
}

describe('createPoller', () => {
  it('fetches at once, then on the interval, with the same period as the legacy page', async () => {
    const { poller, fetch, results } = setup();
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(6000);
    expect(results).toEqual([1, 2, 3, 4]);
    poller.stop();
  });

  it('keeps polling while the tab is hidden, so the session stays alive and alerts still come', async () => {
    const visible = { current: true };
    const { poller, fetch } = setup({ visible });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    visible.current = false;
    poller.visibilityChanged();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetch).toHaveBeenCalledTimes(11);
    poller.stop();
  });

  it('starts while hidden, and fetches at once when the tab is shown again', async () => {
    const visible = { current: false };
    const { poller, fetch } = setup({ visible });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    visible.current = true;
    poller.visibilityChanged();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    // The interval restarts from the moment the tab was shown.
    await vi.advanceTimersByTimeAsync(2999);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    poller.stop();
  });

  it('skips ticks while paused (a save in flight) but a manual refresh still goes through', async () => {
    let paused = true;
    const { poller, fetch } = setup({ paused: () => paused });
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(9000);
    expect(fetch).toHaveBeenCalledTimes(1);
    await poller.refresh();
    expect(fetch).toHaveBeenCalledTimes(2);
    paused = false;
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch).toHaveBeenCalledTimes(3);
    poller.stop();
  });

  it('never runs two fetches at once, and drops the answer that arrives after stop', async () => {
    let release: (() => void) | undefined;
    const results: number[] = [];
    const fetch = vi.fn(() => new Promise<number>((resolve) => (release = () => resolve(7))));
    const poller = createPoller({ fetch, onResult: (r: number) => results.push(r), intervalMs: 1000 });
    poller.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fetch).toHaveBeenCalledTimes(1);
    poller.stop();
    release!();
    await vi.advanceTimersByTimeAsync(0);
    expect(results).toEqual([]);
  });
});

describe('createPoller with the live stream', () => {
  it('runs no timer while live, and polls again within one interval when the stream drops', async () => {
    const { poller, fetch } = setup();
    poller.setLive(true);
    poller.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    poller.setLive(false);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch).toHaveBeenCalledTimes(2);
    poller.setLive(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it('fetches when told the data changed, but not after stop', async () => {
    const { poller, fetch } = setup();
    poller.setLive(true);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    poller.notify();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    poller.stop();
    poller.notify();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('runs one more fetch for changes and refreshes that arrive during a fetch', async () => {
    const releases: (() => void)[] = [];
    let n = 0;
    const results: number[] = [];
    const fetch = vi.fn(() => new Promise<number>((resolve) => releases.push(() => resolve(++n))));
    const poller = createPoller({ fetch, onResult: (r: number) => results.push(r), intervalMs: 1000 });
    poller.setLive(true);
    poller.start();
    poller.notify();
    poller.notify();
    let refreshed = false;
    void poller.refresh().then(() => (refreshed = true));
    expect(fetch).toHaveBeenCalledTimes(1);
    releases[0]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(refreshed).toBe(false); // the running fetch may have read before the save
    releases[1]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(refreshed).toBe(true);
    expect(results).toEqual([1, 2]);
    expect(fetch).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it('holds a change while paused and fetches it on resume', async () => {
    let paused = false;
    const { poller, fetch } = setup({ paused: () => paused });
    poller.setLive(true);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    paused = true;
    poller.notify();
    poller.resume();
    expect(fetch).toHaveBeenCalledTimes(1);
    paused = false;
    poller.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    poller.resume();
    expect(fetch).toHaveBeenCalledTimes(2);
    poller.stop();
  });

  it('tries a failed fetch again while live, until one works', async () => {
    const answers = ['bad', 'bad', 'good', 'good'];
    const fetch = vi.fn(async () => answers.shift()!);
    const poller = createPoller({ fetch, onResult: () => undefined, intervalMs: 3000, failed: (r) => r === 'bad' });
    poller.setLive(true);
    poller.start();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetch).toHaveBeenCalledTimes(3);
    poller.stop();
  });
});
