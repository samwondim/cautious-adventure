import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createWatcher, type Versions } from '../../src/server/live/watcher';

let current: Versions;
let reads: number;
const read = async () => {
  reads++;
  return { ...current };
};

beforeEach(() => {
  vi.useFakeTimers();
  current = { orders: 0, requests: 0, menu: 0, staff: 0, settings: 0 };
  reads = 0;
});
afterEach(() => vi.useRealTimers());

describe('createWatcher', () => {
  it('reads nothing until someone subscribes, and stops when the last one leaves', async () => {
    const watcher = createWatcher(read);
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toBe(0);
    const a = await watcher.subscribe(() => undefined);
    const b = await watcher.subscribe(() => undefined);
    a.unsubscribe();
    expect(watcher.running).toBe(true);
    b.unsubscribe();
    expect(watcher.running).toBe(false);
    const after = reads;
    await vi.advanceTimersByTimeAsync(2000);
    expect(reads).toBe(after);
  });

  it('tells every listener which topics moved, within one interval, and only then', async () => {
    const watcher = createWatcher(read);
    const seen: string[][] = [];
    const sub = await watcher.subscribe((changed) => seen.push([...changed]));
    expect(sub.versions.orders).toBe(0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen).toEqual([]);
    current.orders = 3;
    current.menu = 1;
    await vi.advanceTimersByTimeAsync(250);
    expect(seen).toEqual([['orders', 'menu']]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(seen).toHaveLength(1);
    sub.unsubscribe();
  });

  it('still tells the earlier listeners about a change that a later subscriber already read', async () => {
    const watcher = createWatcher(read);
    const first: number[] = [];
    const a = await watcher.subscribe((_, v) => first.push(v.requests));
    current.requests = 1;
    const b = await watcher.subscribe(() => undefined);
    expect(b.versions.requests).toBe(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(first).toEqual([1]);
    a.unsubscribe();
    b.unsubscribe();
  });

  it('keeps going after a failed read or a listener that throws', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let fail = false;
    const watcher = createWatcher(async () => {
      if (fail) throw new Error('database is locked');
      return read();
    });
    const seen: number[] = [];
    await watcher.subscribe(() => {
      throw new Error('boom');
    });
    await watcher.subscribe((_, v) => seen.push(v.staff));
    fail = true;
    await vi.advanceTimersByTimeAsync(250);
    fail = false;
    current.staff = 2;
    await vi.advanceTimersByTimeAsync(250);
    expect(seen).toEqual([2]);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
