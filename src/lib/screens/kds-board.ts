/** The pure parts of the kitchen screen (PORT_PLAN.md 20.3): timers, colours, tickets and the "completed" flash. */
import type { ApiKdsOrder } from '../api/types';

/** How long a finished ticket stays on screen with its COMPLETED overlay. */
export const FLASH_MS = 3500;
export const LATE_MIN = 10;
export const VERY_LATE_MIN = 20;
/** How long a new ticket pulses. */
export const NEW_PULSE_MS = 2600;
export const DEFAULT_DISH_COLOR = '#4a4a4a';

/** Black or white text for a dish colour, by luminance (the threshold of the legacy page). Anything not `#rrggbb` gets white. */
export function textOn(hex: string | null | undefined): '#111' | '#fff' {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return '#fff';
  const n = parseInt(m[1]!, 16);
  const r = n >> 16;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
}

/** `3:05` (minutes and seconds), then `1:02:05` past an hour, never negative. */
export function fmtTimer(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const ss = String(s % 60).padStart(2, '0');
  if (s < 3600) return `${Math.floor(s / 60)}:${ss}`;
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${ss}`;
}

/** `just now`, `5 min ago`, `1 h 20 min ago`. */
export function fmtAgo(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min ago`;
}

export type Lateness = 'normal' | 'late' | 'very-late';

export function lateness(ageSeconds: number): Lateness {
  if (ageSeconds >= VERY_LATE_MIN * 60) return 'very-late';
  if (ageSeconds >= LATE_MIN * 60) return 'late';
  return 'normal';
}

/** Seconds since the server measured something, plus what has passed on this device since the answer arrived. */
export const elapsedSince = (baseSeconds: number, fetchedAt: number, now: number): number => baseSeconds + Math.max(0, now - fetchedAt) / 1000;

export interface Flash {
  order: ApiKdsOrder;
  until: number;
  fetchedAt: number;
}

export interface Ticket {
  order: ApiKdsOrder;
  flash: boolean;
  fetchedAt: number;
}

/** A copy of the order with every item ready, kept on screen for `FLASH_MS`. */
export function makeFlash(order: ApiKdsOrder, fetchedAt: number, now: number): Flash {
  return { order: { ...order, items: order.items.map((i) => ({ ...i, kds_status: 'ready' as const })) }, until: now + FLASH_MS, fetchedAt };
}

/**
 * The tickets to draw: the open orders from the server, plus any flash whose order has left the list and whose time is
 * not up, in order-number order.
 */
export function visibleTickets(orders: readonly ApiKdsOrder[], fetchedAt: number, flashes: Readonly<Record<number, Flash>>, now: number): Ticket[] {
  const list: Ticket[] = orders.map((order) => ({ order, flash: false, fetchedAt }));
  for (const [id, f] of Object.entries(flashes)) {
    if (f.until <= now) continue;
    if (!orders.some((o) => o.id === Number(id))) list.push({ order: f.order, flash: true, fetchedAt: f.fetchedAt });
  }
  return list.sort((a, b) => a.order.id - b.order.id);
}

/** Drop the flashes whose time is up. Returns the same object when nothing expired. */
export function pruneFlashes(flashes: Record<number, Flash>, now: number): Record<number, Flash> {
  const keep = Object.entries(flashes).filter(([, f]) => f.until > now);
  return keep.length === Object.keys(flashes).length ? flashes : Object.fromEntries(keep);
}

/**
 * Compare a poll with the ids seen before. `known` is null before the first poll, when nothing is new (the page just
 * opened). An order that is still flashing is not new.
 */
export function findNewTickets(known: ReadonlySet<number> | null, orders: readonly ApiKdsOrder[], flashes: Readonly<Record<number, Flash>>): { fresh: number[]; known: Set<number> } {
  const ids = new Set(orders.map((o) => o.id));
  const fresh = known === null ? [] : [...ids].filter((id) => !known.has(id) && !flashes[id]);
  return { fresh, known: ids };
}

export const openCount = (tickets: readonly Ticket[]): number => tickets.filter((t) => !t.flash).length;

/** What the kitchen sees when a tap on READY is refused (the sentences of the legacy kitchen page). */
export function readyErrorMessage(code: string | undefined): string {
  switch (code) {
    case 'order_not_editable':
      return 'That order was already closed by the cashier.';
    case 'not_a_kitchen_item':
      return 'That item does not go to the kitchen.';
    case 'not_allowed':
      return 'This account cannot mark items ready.';
    case 'too_many_attempts':
      return 'Too many requests. Wait a moment and tap again.';
    default:
      return 'Could not save. Check the connection and tap again.';
  }
}
