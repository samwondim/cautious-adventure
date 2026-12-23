import { describe, expect, it } from 'vitest';
import { WAITER_LAST_KEY, WAITER_NAMES_KEY, forgetWaiter, getLastWaiter, getWaiterNames, isActiveChip, rememberWaiter, type StorageLike } from '../../../src/lib/screens/waiter-names';

function memory(initial: Record<string, string> = {}): StorageLike & { data: Record<string, string> } {
  const data = { ...initial };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

describe('waiter name chips', () => {
  it('keeps the legacy storage keys', () => {
    expect(WAITER_NAMES_KEY).toBe('originWaiterNames');
    expect(WAITER_LAST_KEY).toBe('originLastWaiter');
  });

  it('puts the newest first, drops a repeat ignoring case, and keeps eight', () => {
    const s = memory();
    for (const n of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I']) rememberWaiter(s, n);
    expect(getWaiterNames(s)).toEqual(['I', 'H', 'G', 'F', 'E', 'D', 'C', 'B']);
    rememberWaiter(s, ' c ');
    expect(getWaiterNames(s)).toEqual(['c', 'I', 'H', 'G', 'F', 'E', 'D', 'B']);
    expect(getLastWaiter(s)).toBe('c');
  });

  it('ignores an empty name and forgets one on request', () => {
    const s = memory();
    rememberWaiter(s, 'Sara');
    rememberWaiter(s, '   ');
    expect(getWaiterNames(s)).toEqual(['Sara']);
    expect(forgetWaiter(s, 'SARA')).toEqual([]);
    expect(getWaiterNames(s)).toEqual([]);
  });

  it('survives broken or missing storage', () => {
    expect(getWaiterNames(memory({ [WAITER_NAMES_KEY]: '{not json' }))).toEqual([]);
    expect(getWaiterNames(memory({ [WAITER_NAMES_KEY]: '{"a":1}' }))).toEqual([]);
    expect(getWaiterNames(null)).toEqual([]);
    expect(() => rememberWaiter(null, 'X')).not.toThrow();
    const full: StorageLike = { getItem: () => null, setItem: () => { throw new Error('quota'); } };
    expect(() => rememberWaiter(full, 'X')).not.toThrow();
  });

  it('marks the chip that matches the typed name', () => {
    expect(isActiveChip('Sara', ' sara ')).toBe(true);
    expect(isActiveChip('Sara', 'sar')).toBe(false);
  });
});
