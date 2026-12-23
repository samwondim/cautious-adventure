'use client';

import { ConfirmDialog } from '@/components/origin/ConfirmDialog';
import { apiPost } from '@/lib/api/client';
import type { ApiOrder, ApiOrderItem } from '@/lib/api/types';
import { toActionResult } from '../hooks';

export type OrderConfirmation = { kind: 'reject'; order: ApiOrder } | { kind: 'remove'; item: ApiOrderItem } | { kind: 'reduce'; item: ApiOrderItem };

/**
 * The three confirmations of the order cards (PORT_PLAN.md 20.4 C16, C17, C19): reject an order, remove an item,
 * reduce a quantity. The dialog waits for the server's answer. When a cashier's reject needs the Super Admin PIN the
 * dialog closes and `onNeedPin` opens the PIN dialog.
 */
export function OrderConfirm({ confirmation, onClose, onNeedPin, onDone }: { confirmation: OrderConfirmation | null; onClose: () => void; onNeedPin: (order: ApiOrder) => void; onDone: () => void }) {
  let title = '';
  let description = '';
  let label = '';
  let run: () => Promise<ReturnType<typeof toActionResult>> = async () => ({ ok: true });

  if (confirmation?.kind === 'reject') {
    const { order } = confirmation;
    title = 'Reject order';
    description = `Reject and remove table ${order.table_no}? The order disappears from every screen.`;
    label = 'Reject order';
    run = async () => {
      const result = await apiPost(`orders/${order.id}/reject`, {});
      if (!result.ok && result.error === 'admin_pin_required') {
        onNeedPin(order);
        return { ok: true };
      }
      return toActionResult(result);
    };
  } else if (confirmation?.kind === 'remove') {
    const { item } = confirmation;
    title = 'Remove item';
    description = `Remove ${item.quantity}x ${item.item_name}? This will be recorded in the reports.`;
    label = 'Remove item';
    run = async () => toActionResult(await apiPost(`order-items/${item.id}/remove`));
  } else if (confirmation?.kind === 'reduce') {
    const { item } = confirmation;
    title = 'Reduce quantity';
    description = `Reduce ${item.item_name} from ${item.quantity} to ${item.quantity - 1}? This will be recorded in the reports.`;
    label = 'Reduce quantity';
    run = async () => toActionResult(await apiPost(`order-items/${item.id}/reduce`, { quantity: item.quantity - 1 }));
  }

  return (
    <ConfirmDialog
      open={confirmation !== null}
      onOpenChange={(open) => !open && onClose()}
      title={title}
      description={description}
      confirmLabel={label}
      destructive
      onConfirm={async () => {
        const result = await run();
        onDone();
        return result;
      }}
    />
  );
}
