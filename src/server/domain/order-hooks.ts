/**
 * Phase 5 hook. Called once after `complete_order` or `delete_order` has
 * committed. Phase 5 fills it in to append the auto-log line (PORT_PLAN.md 6.4).
 * It runs after the commit and must never change the outcome of the request, so
 * the callers swallow anything it throws.
 */
import type { AppContext } from '../context';

export interface OrderClosedEvent {
  orderId: number;
  /** `completed` for `complete_order`, `cancelled` for `delete_order`. */
  outcome: 'completed' | 'cancelled';
  staffId: number;
  staffName: string;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function onOrderClosed(_app: AppContext, _event: OrderClosedEvent): void {
  // Intentionally empty until phase 5.
}
