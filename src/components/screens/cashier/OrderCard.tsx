'use client';

import { Ban, Camera, Flame, Minus, Plus, Receipt, User, X, CircleCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { ApiOrder, ApiOrderItem } from '@/lib/api/types';
import { formatBirr, formatTime } from '@/lib/format';
import { kitchenState } from '@/lib/screens/kitchen-state';
import { canReduceItem, canRemoveItem, rejectLabel } from '@/lib/screens/reject-window';
import { cn } from '@/lib/utils';

export interface OrderCardProps {
  order: ApiOrder;
  role: 'admin' | 'cashier' | 'waitress';
  /** Seconds of the reject window left (0 when it is over). */
  secondsLeft: number;
  waitressManual: boolean;
  onAddItem: (orderId: number) => void;
  onOpenPayment: (orderId: number) => void;
  onReject: (orderId: number) => void;
  onRemoveItem: (item: ApiOrderItem) => void;
  onReduceItem: (item: ApiOrderItem) => void;
}

/** One open order (PORT_PLAN.md 20.4 C11 to C22). Status shows as words and a border, never colour alone. */
export function OrderCard({ order, role, secondsLeft, waitressManual, onAddItem, onOpenPayment, onReject, onRemoveItem, onReduceItem }: OrderCardProps) {
  const isWaitress = role === 'waitress';
  const kitchen = kitchenState(order.items);
  const sentMethods = order.receipts.map((r) => r.method).join(' + ');
  const reject = rejectLabel(role, secondsLeft);
  const canAdd = !isWaitress || waitressManual;

  return (
    <article
      aria-label={`Table ${order.table_no}`}
      data-testid="order-card"
      className={cn(
        'flex flex-col gap-2 rounded-card border border-line-2 border-l-[10px] bg-card p-4 shadow-card',
        order.source === 'manual' ? 'border-l-accent' : 'border-l-warn',
        kitchen.done && 'border-l-ok ring-2 ring-ok/50',
        !isWaitress && order.receipt_sent_at && 'ring-2 ring-accent/70',
      )}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h3 className="font-display text-xl font-semibold tracking-[0.04em] break-words uppercase">Table {order.table_no}</h3>
        {order.waiter_name && !isWaitress && (
          <span className="inline-flex items-center gap-1 rounded-badge border border-line bg-hover px-2 py-0.5 text-xs text-muted">
            <User aria-hidden className="size-3" />
            {order.waiter_name}
          </span>
        )}
        {order.source === 'manual' && <span className="rounded-badge border border-line bg-hover px-2 py-0.5 font-display text-[11px] tracking-[0.08em] text-accent uppercase">Manual</span>}
      </header>
      <p className="text-xs text-muted">Sent at {formatTime(order.created_at)}</p>

      {kitchen.has && (
        <p className={cn('flex items-center gap-2 rounded-control border px-2.5 py-1.5 text-xs font-semibold', kitchen.done ? 'border-ok-line bg-ok-bg' : 'border-warn-line bg-warn-bg')}>
          {kitchen.done ? <CircleCheck aria-hidden className="size-4 text-ok" /> : <Flame aria-hidden className="size-4 text-warn" />}
          {kitchen.done ? (isWaitress ? 'Kitchen finished.' : 'Kitchen finished. You can press Complete.') : `In the kitchen: ${kitchen.ready} of ${kitchen.total} ready`}
        </p>
      )}
      {!order.needs_receipt ? (
        <p className="flex items-center gap-2 rounded-control border border-dashed border-line px-2.5 py-1.5 text-xs text-muted">
          <Ban aria-hidden className="size-4" />
          No payment receipt needed for this order
        </p>
      ) : (
        order.receipt_sent_at && (
          <p className="flex items-center gap-2 rounded-control border border-accent/60 bg-hover px-2.5 py-1.5 text-xs font-semibold">
            <Receipt aria-hidden className="size-4 text-accent" />
            {isWaitress ? 'Receipt sent. Waiting for the cashier' : `Receipt received${order.receipt_sent_by ? ` from ${order.receipt_sent_by}` : ''}`} ({sentMethods})
          </p>
        )
      )}

      <ul className="grid">
        {order.items.length === 0 && <li className="text-sm text-muted-2">No items</li>}
        {order.items.map((item) => (
          <li key={item.id} className="flex min-h-11 items-center justify-between gap-2 border-b border-line-2 text-sm last:border-b-0">
            <span className="flex min-w-0 items-center gap-2">
              {item.kds_status !== 'none' && (
                <span
                  role="img"
                  aria-label={item.kds_status === 'ready' ? 'Ready' : 'Cooking'}
                  title={item.kds_status === 'ready' ? 'Ready' : 'Cooking'}
                  className={cn('size-2.5 shrink-0 rounded-full', item.kds_status === 'ready' ? 'bg-ok' : 'bg-warn')}
                />
              )}
              <span className="break-words">
                {item.quantity}x {item.item_name}
              </span>
            </span>
            <span className="flex shrink-0 items-center gap-1">
              <span className="tabular-nums">{formatBirr(item.price_cents * item.quantity)}</span>
              {canReduceItem(role) && (
                <Button type="button" variant="outline" size="icon-sm" className="size-10" aria-label={`Reduce ${item.item_name} by one`} title="Reduce quantity by 1" onClick={() => onReduceItem(item)}>
                  <Minus aria-hidden />
                </Button>
              )}
              {canRemoveItem(role, secondsLeft) && (
                <Button type="button" variant="ghost" size="icon-sm" className="size-10 text-err" aria-label={`Remove ${item.item_name}`} onClick={() => onRemoveItem(item)}>
                  <X aria-hidden />
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="text-right font-display tracking-[0.04em] uppercase">
        Total: <span className="tabular-nums">{formatBirr(order.total_cents)}</span>
      </p>

      <div className="flex flex-wrap gap-2">
        {canAdd && (
          <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={() => onAddItem(order.id)}>
            <Plus aria-hidden />
            Add item
          </Button>
        )}
        {isWaitress ? (
          order.needs_receipt && (
            <Button type="button" className="min-h-11 flex-1" onClick={() => onOpenPayment(order.id)}>
              <Camera aria-hidden />
              {order.receipt_sent_at ? 'Change receipt' : 'Send receipt'}
            </Button>
          )
        ) : (
          <Button type="button" className="min-h-11 flex-1" onClick={() => onOpenPayment(order.id)}>
            Complete
          </Button>
        )}
      </div>
      {!isWaitress && (
        <Button type="button" variant="outline" className={cn('min-h-11 w-full text-err', reject.locked && 'opacity-80')} data-locked={reject.locked} onClick={() => onReject(order.id)}>
          {reject.text}
        </Button>
      )}
    </article>
  );
}
