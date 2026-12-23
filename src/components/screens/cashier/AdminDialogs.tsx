'use client';

import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FormDialog } from '@/components/origin/FormDialog';
import { notify } from '@/components/origin/notify';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { apiGet, apiPost } from '@/lib/api/client';
import { failureMessage } from '@/lib/error-messages';
import { windowWords } from '@/lib/screens/reject-window';
import { ScreenDialog } from '../ScreenDialog';
import { toActionResult } from '../hooks';

/** The Super Admin PIN, asked when a cashier rejects an order after the window (PORT_PLAN.md 20.4 C20). */
export function RejectPinDialog({ orderId, tableNo, windowSeconds, onClose, onDone }: { orderId: number; tableNo: string; windowSeconds: number; onClose: () => void; onDone: () => void }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const value = pin.trim();
    if (!value) return setError('Enter the Super Admin PIN.');
    setBusy(true);
    setError(null);
    const result = await apiPost(`orders/${orderId}/reject`, { admin_pin: value });
    setBusy(false);
    if (result.ok) {
      onDone();
      onClose();
      return;
    }
    setPin('');
    if (result.error !== 'not_authenticated') setError(result.error === 'wrong_admin_pin' ? 'Wrong Super Admin PIN.' : failureMessage(result));
  }

  return (
    <ScreenDialog open onOpenChange={(open) => !open && onClose()} title="Super Admin PIN needed" description={`This order is older than ${windowWords(windowSeconds)}. Ask a Super Admin to type their PIN to reject table ${tableNo}.`}>
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label htmlFor="override-pin" className="sr-only">
          Super Admin PIN
        </label>
        <Input id="override-pin" type="password" inputMode="numeric" autoComplete="off" placeholder="Super Admin PIN" className="h-11" autoFocus value={pin} onChange={(e) => setPin(e.target.value)} />
        {error && (
          <p role="alert" className="rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
            {error}
          </p>
        )}
        <Button type="submit" variant="destructive" className="min-h-12" disabled={busy} aria-busy={busy}>
          {busy && <Loader2 aria-hidden className="animate-spin" />}
          Reject order
        </Button>
      </form>
    </ScreenDialog>
  );
}

/** The delivery names that never ask for a receipt (C8). */
export function NoReceiptNamesDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [names, setNames] = useState<string | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    let cancelled = false;
    void apiGet<{ names: string }>('settings/no-receipt-names').then((r) => {
      if (cancelled) return;
      if (r.ok) setNames(r.names);
      else {
        if (r.error !== 'not_authenticated') notify.error(failureMessage(r));
        close.current();
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="No-receipt names"
      description="Orders whose table name is one of these never ask for a payment receipt (delivery companies like Beu, Lomi). Write the names separated by commas."
      submitLabel="Save names"
      onSubmit={async (data) => {
        const result = await apiPost<{ names: string }>('settings/no-receipt-names', { names: String(data.get('names') ?? '') });
        if (result.ok) {
          notify.success(`Saved: ${result.names || 'the list is empty, so every order needs a receipt'}`);
          onSaved();
        }
        return toActionResult(result);
      }}
    >
      <label htmlFor="no-receipt-names" className="sr-only">
        Names, separated by commas
      </label>
      <Textarea id="no-receipt-names" name="names" key={names === null ? 'loading' : 'ready'} defaultValue={names ?? ''} disabled={names === null} placeholder="Beu, Lomi" autoComplete="off" />
    </FormDialog>
  );
}

/** Wipe all orders (C9). One step with the PIN and the full warning, in place of the two stacked prompts. */
export function MasterResetDialog({ onClose }: { onClose: () => void }) {
  return (
    <FormDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="Master reset"
      description="This permanently deletes all orders, order history and table requests. The server saves a full backup snapshot right before wiping (see the Backups page), but make sure you already downloaded today's CSV report too."
      submitLabel="Wipe all orders"
      destructive
      onSubmit={async (data) => {
        const pin = String(data.get('pin') ?? '');
        if (!pin.trim()) return { ok: false, error: 'wrong_admin_pin', message: 'Enter the admin PIN.' };
        const result = await apiPost('admin/reset', { pin });
        if (result.ok) {
          notify.success('System wiped. Reloading.');
          window.setTimeout(() => window.location.reload(), 900);
        }
        return toActionResult(result);
      }}
    >
      <label htmlFor="reset-pin" className="sr-only">
        Admin PIN
      </label>
      <Input id="reset-pin" name="pin" type="password" inputMode="numeric" autoComplete="off" placeholder="Admin PIN" className="h-11" autoFocus />
    </FormDialog>
  );
}
