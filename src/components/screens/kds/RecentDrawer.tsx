'use client';

import { RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/origin/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { apiGet, apiPost } from '@/lib/api/client';
import type { ApiKdsRecent } from '@/lib/api/types';
import { usePolled } from '@/lib/api/use-polled';
import { formatTime } from '@/lib/format';
import { elapsedSince, fmtAgo } from '@/lib/screens/kds-board';
import { toActionResult, useNow } from '../hooks';

/**
 * Recently served orders (K14 to K17). Read while open (on each change of the orders, or every 5 seconds without the
 * live stream), and not at all while closed.
 */
export function RecentDrawer({ open, onOpenChange, onRecalled }: { open: boolean; onOpenChange: (open: boolean) => void; onRecalled: () => void }) {
  const [fetchedAt, setFetchedAt] = useState(0);
  const [now] = useNow(10_000);
  const { data } = usePolled(() => apiGet<{ orders: ApiKdsRecent[] }>('kds/recent'), 5000, { topics: ['orders'], enabled: open, onData: () => setFetchedAt(Date.now()) });
  const [target, setTarget] = useState<ApiKdsRecent | null>(null);

  return (
    <>
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="w-[420px] max-w-full gap-0 bg-card p-0">
          <SheetHeader className="border-b border-line-2 p-4">
            <SheetTitle className="font-display text-lg tracking-[0.08em] uppercase">Recently served</SheetTitle>
            <SheetDescription>Orders the kitchen finished in the last 2 hours.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto p-3.5 pb-8">
            {data === null ? (
              <p className="py-14 text-center font-display tracking-[0.12em] text-muted uppercase">Loading</p>
            ) : data.orders.length === 0 ? (
              <p className="py-14 text-center font-display tracking-[0.12em] text-muted uppercase">Nothing served yet</p>
            ) : (
              <ul className="grid gap-2.5">
                {data.orders.map((o) => (
                  <li key={o.id} data-testid="recent-card" className="rounded-control border border-ok-line border-l-[6px] border-l-ok bg-ok-bg p-3">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-display text-xl tracking-[0.06em] text-accent uppercase">Table {o.table_no}</span>
                      <span className="text-xs whitespace-nowrap">
                        {fmtAgo(elapsedSince(o.ago_seconds, fetchedAt, now))}
                        {o.ready_at ? ` \u00b7 ${formatTime(o.ready_at)}` : ''}
                      </span>
                    </div>
                    <p className="mb-2 min-h-4 text-xs text-muted">{o.waiter_name ?? ''}</p>
                    <ul>
                      {o.items.map((i) => (
                        <li key={i.id} className="py-0.5 text-[15px]">
                          <b className="mr-1.5 font-display">{i.quantity}x</b>
                          {i.item_name}
                        </li>
                      ))}
                    </ul>
                    {o.can_undo ? (
                      <Button type="button" variant="outline" className="mt-2 min-h-11 w-full" onClick={() => setTarget(o)}>
                        <RotateCcw aria-hidden />
                        Bring back to screen
                      </Button>
                    ) : (
                      <p className="mt-2 text-[11px] tracking-[0.06em] uppercase">Paid and closed by the cashier</p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SheetContent>
      </Sheet>
      <ConfirmDialog
        open={target !== null}
        onOpenChange={(next) => !next && setTarget(null)}
        title="Bring order back"
        description={target ? `Bring table ${target.table_no} back to the kitchen screen? Every dish on it will be marked as not ready.` : ''}
        confirmLabel="Bring back"
        onConfirm={async () => {
          if (!target) return { ok: true };
          const result = await apiPost(`kds/orders/${target.id}/recall`);
          if (result.ok) {
            onOpenChange(false);
            onRecalled();
          }
          return toActionResult(result, () => 'Could not bring the whole order back. Check and try again.');
        }}
      />
    </>
  );
}
