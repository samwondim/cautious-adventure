'use client';

import { Loader2, User } from 'lucide-react';
import { useState } from 'react';
import { notify } from '@/components/origin/notify';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiPost } from '@/lib/api/client';
import type { ApiCustomItem, ApiWaiter, MenuResponse } from '@/lib/api/types';
import { failureMessage } from '@/lib/error-messages';
import { toRequestLines, type Cart } from '@/lib/screens/cart';
import { cn } from '@/lib/utils';
import { ScreenDialog } from '../ScreenDialog';
import { OrderBuilder } from './OrderBuilder';

/** What the dialog keeps when it is closed and opened again, as the legacy page did (C36). */
export interface ManualDraft {
  table: string;
  cart: Cart;
  waiterId: number;
}

export const emptyDraft: ManualDraft = { table: '', cart: [], waiterId: 0 };

/** Manual order, phone or walk-in (PORT_PLAN.md 20.4 C31 to C36). */
export function ManualOrderDialog({
  onClose,
  role,
  menu,
  customItems,
  waiters,
  draft,
  onDraft,
  onPlaced,
}: {
  onClose: () => void;
  role: string;
  menu: MenuResponse | null;
  customItems: readonly ApiCustomItem[];
  waiters: readonly ApiWaiter[];
  draft: ManualDraft;
  onDraft: (draft: ManualDraft) => void;
  onPlaced: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isWaitress = role === 'waitress';
  const waiterId = waiters.some((w) => w.id === draft.waiterId) ? draft.waiterId : 0;
  const tableEmpty = draft.table.trim() === '';

  async function submit() {
    setError(null);
    if (tableEmpty) return setError('Enter a table number or name.');
    if (!draft.cart.length) return setError('Add at least one item.');
    if (!isWaitress && waiters.length && !waiterId) return setError('Choose the waitress who took this order.');
    setBusy(true);
    const result = await apiPost('orders', { table_no: draft.table.trim(), items: toRequestLines(draft.cart), waiter_id: isWaitress ? 0 : waiterId });
    setBusy(false);
    if (result.ok) {
      onDraft(emptyDraft);
      onPlaced();
      onClose();
    } else if (result.error !== 'not_authenticated') {
      setError(`Could not submit the order. ${failureMessage(result)}`);
      notify.error(failureMessage(result));
    }
  }

  return (
    <ScreenDialog open onOpenChange={(open) => !open && onClose()} title="Manual order" description="Phone or walk-in order." wide>
      <form
        autoComplete="off"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
        }}
        className="grid gap-3"
      >
        <div>
          <label htmlFor="manual-table" className="sr-only">
            Table number or name
          </label>
          <Input
            id="manual-table"
            name="manual_table_field"
            autoComplete="off"
            placeholder="Write the table number or name first"
            value={draft.table}
            onChange={(e) => onDraft({ ...draft, table: e.target.value })}
            className={cn('h-11 text-base', tableEmpty && 'border-accent ring-2 ring-accent/40')}
          />
          <p aria-hidden={!tableEmpty} className={cn('mt-1 text-xs text-accent', !tableEmpty && 'invisible')}>
            Start by writing the table number.
          </p>
        </div>

        {!isWaitress && (
          <fieldset className={cn('rounded-control border p-3', waiters.length && !waiterId ? 'border-warn' : 'border-line-2')}>
            <legend className="flex items-center gap-1.5 px-1 font-display text-[11px] tracking-[0.08em] text-muted uppercase">
              <User aria-hidden className="size-3" />
              Waitress who took this order
            </legend>
            {waiters.length === 0 ? (
              <p className="text-sm text-muted">No waitress accounts yet. Add them in Staff and access (role: Waitress). The order will have no waitress.</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {waiters.map((w) => (
                  <Button key={w.id} type="button" variant="outline" size="sm" className={cn('min-h-10 rounded-full px-4', w.id === waiterId && 'border-accent text-accent')} aria-pressed={w.id === waiterId} onClick={() => onDraft({ ...draft, waiterId: w.id })}>
                    {w.name}
                  </Button>
                ))}
              </div>
            )}
          </fieldset>
        )}

        <OrderBuilder menu={menu} customItems={customItems} cart={draft.cart} onChange={(cart) => onDraft({ ...draft, cart })} totalLabel="Total">
          {error && (
            <p role="alert" className="mb-2 rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
              {error}
            </p>
          )}
          <Button type="button" className="min-h-12 w-full" disabled={busy} aria-busy={busy} onClick={submit}>
            {busy && <Loader2 aria-hidden className="animate-spin" />}
            {busy ? 'Submitting' : 'Submit order'}
          </Button>
        </OrderBuilder>
      </form>
    </ScreenDialog>
  );
}
