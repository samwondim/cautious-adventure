/**
 * Called once after `complete_order` or `delete_order` has committed: appends the
 * auto-log line (PORT_PLAN.md 6.4, src/server/domain/autolog.ts). It runs after the
 * commit and must never change the outcome of the request, so it catches and logs
 * its own failures, and the callers swallow anything else it throws.
 */
import type { AppContext } from '../context';
import { appendAutolog } from './autolog';
import { errorMessage } from '../errors';

export interface OrderClosedEvent {
  orderId: number;
  /** `completed` for `complete_order`, `cancelled` for `delete_order`. */
  outcome: 'completed' | 'cancelled';
  staffId: number;
  staffName: string;
}

export async function onOrderClosed(app: AppContext, event: OrderClosedEvent): Promise<void> {
  try {
    await appendAutolog(app, event);
  } catch (err) {
    console.error(`auto-log failed for order ${event.orderId}:`, errorMessage(err));
  }
}
