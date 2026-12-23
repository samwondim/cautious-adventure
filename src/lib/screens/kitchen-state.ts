/** How far the kitchen is with an order, for the banner and the dots on a cashier card (PORT_PLAN.md 20.4 C13). */
import type { ApiOrderItem } from '../api/types';

export interface KitchenState {
  has: boolean;
  done: boolean;
  ready: number;
  total: number;
}

export function kitchenState(items: readonly Pick<ApiOrderItem, 'kds_status'>[]): KitchenState {
  const kitchen = items.filter((i) => i.kds_status === 'pending' || i.kds_status === 'ready');
  const ready = kitchen.filter((i) => i.kds_status === 'ready').length;
  return { has: kitchen.length > 0, done: kitchen.length > 0 && ready === kitchen.length, ready, total: kitchen.length };
}
