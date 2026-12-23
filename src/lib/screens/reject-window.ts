/** The reject window of a cashier (PORT_PLAN.md 20.4 C15, C18 to C20). The server decides; this only draws the countdown. */
import type { ApiOrder } from '../api/types';

/** Seconds of the window left, counted from the server's `age_seconds` plus the time since it arrived. */
export function rejectSecondsLeft(order: Pick<ApiOrder, 'age_seconds'>, fetchedAt: number, now: number, windowSeconds: number): number {
  const age = order.age_seconds + Math.max(0, now - fetchedAt) / 1000;
  return Math.max(0, Math.ceil(windowSeconds - age));
}

export interface RejectLabel {
  text: string;
  locked: boolean;
}

export const formatCountdown = (seconds: number): string => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

export function rejectLabel(role: string, secondsLeft: number): RejectLabel {
  if (role === 'admin') return { text: 'Reject order', locked: false };
  if (secondsLeft > 0) return { text: `Reject order (${formatCountdown(secondsLeft)})`, locked: false };
  return { text: 'Reject locked: needs Super Admin PIN', locked: true };
}

/** The remove-item cross: the admin always; a cashier only while the window is open; a waitress never. */
export const canRemoveItem = (role: string, secondsLeft: number): boolean => role === 'admin' || (role !== 'waitress' && secondsLeft > 0);

/** The reduce-by-one minus: the admin only. */
export const canReduceItem = (role: string): boolean => role === 'admin';

/** "This order is older than 5 minutes": the window in words. */
export function windowWords(windowSeconds: number): string {
  if (windowSeconds % 60 === 0) {
    const m = windowSeconds / 60;
    return `${m} minute${m === 1 ? '' : 's'}`;
  }
  return `${windowSeconds} seconds`;
}
