'use client';

import { Check, CircleCheck, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatTime } from '@/lib/format';
import { DEFAULT_DISH_COLOR, elapsedSince, fmtTimer, lateness, textOn, type Ticket } from '@/lib/screens/kds-board';
import { cn } from '@/lib/utils';

const TOP: Record<ReturnType<typeof lateness>, string> = { normal: 'border-t-accent', late: 'border-t-warn', 'very-late': 'border-t-err' };

/** One kitchen ticket: a coloured box per dish with a big READY button (K5 to K11). */
export function KitchenTicket({
  ticket,
  now,
  isNew,
  savingIds,
  onToggle,
}: {
  ticket: Ticket;
  now: number;
  isNew: boolean;
  savingIds: ReadonlySet<number>;
  onToggle: (itemId: number, makeReady: boolean, orderId: number) => void;
}) {
  const { order, flash, fetchedAt } = ticket;
  const age = elapsedSince(order.age_seconds, fetchedAt, now);
  const level = lateness(age);
  return (
    <article
      aria-label={`Table ${order.table_no}`}
      data-testid="kitchen-ticket"
      data-lateness={level}
      className={cn('relative overflow-hidden rounded-card border-2 border-t-[10px] border-line bg-card p-3.5', TOP[level], isNew && 'animate-[ticket-new_1.2s_ease-out_2]')}
    >
      <header className="flex items-baseline justify-between gap-2">
        <h2 className="font-display text-[1.7rem] leading-tight font-semibold tracking-[0.06em] break-words text-accent uppercase">Table {order.table_no}</h2>
        <p className="flex shrink-0 items-baseline gap-2 font-display text-xl tabular-nums">
          {level !== 'normal' && <span className={cn('text-[11px] tracking-[0.08em] uppercase', level === 'very-late' ? 'text-err' : 'text-warn')}>{level === 'very-late' ? 'Very late' : 'Late'}</span>}
          <span data-timer>{fmtTimer(age)}</span>
        </p>
      </header>
      <p className="mb-3 text-xs text-muted">
        Sent {formatTime(order.created_at)}
        {order.waiter_name ? ` \u00b7 ${order.waiter_name}` : ''}
      </p>
      <ul className="grid gap-2.5">
        {order.items.map((item) => {
          const ready = item.kds_status === 'ready' || flash;
          const color = item.kds_color || DEFAULT_DISH_COLOR;
          const saving = savingIds.has(item.id);
          return (
            <li
              key={item.id}
              data-testid="kitchen-dish"
              data-ready={ready}
              className={cn('rounded-control border-2 border-fg/15 p-3', ready && 'bg-ok text-on-accent')}
              style={ready ? undefined : { backgroundColor: color, color: textOn(color) }}
            >
              <div className="flex items-center gap-3">
                <span className="min-w-14 rounded-control bg-black/30 px-1.5 py-2 text-center font-display text-[2.1rem] leading-none tabular-nums text-white">{item.quantity}x</span>
                <div className="min-w-0">
                  <p className={cn('font-display text-[1.55rem] leading-[1.15] tracking-[0.04em] break-words uppercase', ready && 'line-through decoration-2')}>{item.item_name}</p>
                  {!ready && <p className="mt-0.5 text-xs tabular-nums opacity-85">Waiting {fmtTimer(elapsedSince(item.wait_seconds, fetchedAt, now))}</p>}
                </div>
              </div>
              <Button
                type="button"
                disabled={flash || saving}
                aria-busy={saving}
                aria-label={ready ? `Ready, tap to undo: ${item.quantity} ${item.item_name}` : `Mark ready: ${item.quantity} ${item.item_name}`}
                onClick={() => onToggle(item.id, !ready, order.id)}
                className={cn(
                  'mt-3 min-h-16 w-full text-2xl tracking-[0.14em]',
                  ready ? 'border-2 border-current bg-transparent text-base text-inherit hover:bg-black/10' : 'bg-fg text-page hover:bg-fg hover:brightness-95',
                )}
              >
                {saving ? <Loader2 aria-hidden className="animate-spin" /> : ready ? <Check aria-hidden /> : null}
                {ready ? 'Ready, tap to undo' : 'Ready'}
              </Button>
            </li>
          );
        })}
      </ul>
      {flash && (
        <div role="status" className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-ok text-on-accent">
          <CircleCheck aria-hidden className="size-14" />
          <p className="font-display text-4xl tracking-[0.2em] uppercase">Completed</p>
          <p className="text-sm">The cashier has been told.</p>
        </div>
      )}
    </article>
  );
}
