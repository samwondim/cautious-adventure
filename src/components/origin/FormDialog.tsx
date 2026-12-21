'use client';

import { useState, type FormEvent, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import type { ActionResult } from '@/lib/action-result';
import { notify } from './notify';

/**
 * A dialog with a form (PORT_PLAN.md 18.3.1: anything consequential opens in a dialog that must be finished or
 * cancelled). The submit button is busy until the server answers. A refusal stays in the dialog, in plain words, and is
 * also announced as an error toast; a success closes it. Fields are plain inputs inside `children`.
 */
export function FormDialog({
  trigger,
  open: controlledOpen,
  onOpenChange,
  title,
  description,
  submitLabel,
  destructive = false,
  successMessage,
  onSubmit,
  children,
}: {
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  submitLabel: string;
  destructive?: boolean;
  /** A toast for the success. Leave it out when the screen already shows the change. */
  successMessage?: string | ((result: Extract<ActionResult, { ok: true }>) => string);
  onSubmit: (data: FormData) => Promise<ActionResult>;
  children: ReactNode;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (next: boolean) => {
    if (busy) return;
    setOwnOpen(next);
    onOpenChange?.(next);
    if (!next) setError(null);
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const result = await onSubmit(data);
      if (result.ok) {
        setOwnOpen(false);
        onOpenChange?.(false);
        const message = typeof successMessage === 'function' ? successMessage(result) : successMessage;
        if (message) notify.success(message);
      } else {
        setError(result.message);
        notify.error(result.message);
      }
    } catch {
      const message = 'The server did not answer, so nothing was changed. Try again.';
      setError(message);
      notify.error(message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      {trigger && <DialogTrigger asChild>{trigger}</DialogTrigger>}
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle className="font-display text-lg font-medium tracking-[0.04em] uppercase">{title}</DialogTitle>
            <DialogDescription asChild>
              <div className="text-sm text-muted">{description}</div>
            </DialogDescription>
          </DialogHeader>
          {children}
          {error && (
            <p role="alert" className="rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={() => change(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={busy} aria-busy={busy}>
              {busy && <Loader2 aria-hidden className="animate-spin" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
