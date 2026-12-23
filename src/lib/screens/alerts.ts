/**
 * What changed between two polls of the cashier screen, and so whether to play the sound and open the receipt popup
 * (PORT_PLAN.md 20.4 C24 to C28). Each memory is null before the first poll: opening the page is never an alert.
 */
import type { ApiCompletedOrder, ApiOrder } from '../api/types';
import { kitchenState } from './kitchen-state';

export interface AlertMemory {
  pending: ReadonlySet<number> | null;
  kitchenDone: ReadonlySet<number> | null;
  receiptSent: ReadonlyMap<number, string> | null;
  completed: ReadonlySet<number> | null;
}

export const emptyMemory: AlertMemory = { pending: null, kitchenDone: null, receiptSent: null, completed: null };

export interface OrdersChange {
  memory: AlertMemory;
  /** Play the sound. */
  alert: boolean;
  /** Orders whose receipt was just sent, to queue for the popup (never for a waitress). */
  receiptsToQueue: number[];
}

export function onOrders(memory: AlertMemory, orders: readonly ApiOrder[], role: string): OrdersChange {
  const ids = new Set(orders.map((o) => o.id));
  const newOrder = memory.pending !== null && [...ids].some((id) => !memory.pending!.has(id));

  const done = new Set(orders.filter((o) => kitchenState(o.items).done).map((o) => o.id));
  const newlyDone = memory.kitchenDone !== null && [...done].some((id) => !memory.kitchenDone!.has(id));

  const sent = new Map(orders.filter((o) => o.receipt_sent_at).map((o) => [o.id, String(o.receipt_sent_at)] as const));
  let receiptsToQueue: number[] = [];
  let receiptAlert = false;
  if (role !== 'waitress' && memory.receiptSent !== null) {
    receiptsToQueue = [...sent].filter(([id, at]) => memory.receiptSent!.get(id) !== at).map(([id]) => id);
    receiptAlert = receiptsToQueue.length > 0;
  }
  return {
    memory: { ...memory, pending: ids, kitchenDone: done, receiptSent: role === 'waitress' ? memory.receiptSent : sent },
    alert: newOrder || newlyDone || receiptAlert,
    receiptsToQueue,
  };
}

/** A completed order with a waitress name that was not there before: alert the cashier (not a waitress). */
export function onCompleted(memory: AlertMemory, completed: readonly ApiCompletedOrder[], role: string): { memory: AlertMemory; alert: boolean } {
  const ids = new Set(completed.map((o) => o.id));
  const alert = memory.completed !== null && role !== 'waitress' && completed.some((o) => !memory.completed!.has(o.id) && !!o.waiter_name);
  return { memory: { ...memory, completed: ids }, alert };
}

/** Queue ids without repeats. */
export const enqueueReceipts = (queue: readonly number[], ids: readonly number[]): number[] => [...queue, ...ids.filter((id) => !queue.includes(id))];

/** Take the next queued order that still has a receipt on screen; orders that vanished or have none are skipped. */
export function nextReceiptPopup(queue: readonly number[], orders: readonly ApiOrder[]): { open: number | null; queue: number[] } {
  const rest = [...queue];
  while (rest.length) {
    const id = rest.shift()!;
    const order = orders.find((o) => o.id === id);
    if (order && order.receipts.length) return { open: id, queue: rest };
  }
  return { open: null, queue: rest };
}
