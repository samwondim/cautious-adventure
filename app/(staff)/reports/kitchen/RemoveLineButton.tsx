'use client';

import { X } from 'lucide-react';
import { ConfirmDialog } from '@/components/origin/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { removeKitchenLine } from './actions';

/** The small "x" next to a dish in the sent-out list. It opens a dialog; nothing is removed until it is confirmed. */
export function RemoveLineButton({ id, label, detail }: { id: number; label: string; detail: string }) {
  return (
    <ConfirmDialog
      trigger={
        <Button type="button" variant="ghost" size="icon-sm" className="size-6 text-muted hover:text-err" aria-label={`Remove ${label} from the kitchen log`}>
          <X aria-hidden className="size-3" />
        </Button>
      }
      title="Remove this kitchen line?"
      description={
        <>
          <p>
            {label} {detail}
          </p>
          <p className="mt-2">It will no longer count in the kitchen report. This cannot be undone.</p>
        </>
      }
      confirmLabel="Remove line"
      destructive
      successMessage="Kitchen line removed."
      onConfirm={() => removeKitchenLine(id)}
    />
  );
}
