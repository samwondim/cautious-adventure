import { describe, expect, it } from 'vitest';
import { canReduceItem, canRemoveItem, formatCountdown, rejectLabel, rejectSecondsLeft, windowWords } from '../../../src/lib/screens/reject-window';
import { kitchenState } from '../../../src/lib/screens/kitchen-state';

describe('reject window', () => {
  it('counts down from the server age plus the time since the answer arrived', () => {
    expect(rejectSecondsLeft({ age_seconds: 100 }, 0, 0, 300)).toBe(200);
    expect(rejectSecondsLeft({ age_seconds: 100 }, 0, 30_500, 300)).toBe(170);
    expect(rejectSecondsLeft({ age_seconds: 400 }, 0, 0, 300)).toBe(0);
  });

  it('labels: the admin always rejects; a cashier sees the countdown, then the lock', () => {
    expect(rejectLabel('admin', 0)).toEqual({ text: 'Reject order', locked: false });
    expect(rejectLabel('cashier', 125)).toEqual({ text: 'Reject order (2:05)', locked: false });
    expect(rejectLabel('cashier', 0)).toEqual({ text: 'Reject locked: needs Super Admin PIN', locked: true });
    expect(formatCountdown(9)).toBe('0:09');
  });

  it('the remove cross: admin always, cashier inside the window, waitress never', () => {
    expect(canRemoveItem('admin', 0)).toBe(true);
    expect(canRemoveItem('cashier', 1)).toBe(true);
    expect(canRemoveItem('cashier', 0)).toBe(false);
    expect(canRemoveItem('waitress', 100)).toBe(false);
    expect(canReduceItem('admin')).toBe(true);
    expect(canReduceItem('cashier')).toBe(false);
  });

  it('says the window in words', () => {
    expect(windowWords(300)).toBe('5 minutes');
    expect(windowWords(60)).toBe('1 minute');
    expect(windowWords(90)).toBe('90 seconds');
  });
});

describe('kitchenState', () => {
  it('counts only kitchen items', () => {
    expect(kitchenState([{ kds_status: 'none' }])).toEqual({ has: false, done: false, ready: 0, total: 0 });
    expect(kitchenState([{ kds_status: 'ready' }, { kds_status: 'pending' }, { kds_status: 'none' }])).toEqual({ has: true, done: false, ready: 1, total: 2 });
    expect(kitchenState([{ kds_status: 'ready' }, { kds_status: 'none' }])).toEqual({ has: true, done: true, ready: 1, total: 1 });
  });
});
