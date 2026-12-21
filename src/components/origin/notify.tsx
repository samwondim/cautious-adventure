'use client';

import { toast } from 'sonner';

/**
 * Toasts for the staff pages (PORT_PLAN.md 18.3.5). No toast for what the screen already shows.
 * Errors carry `role="alert"` so a screen reader announces them at once.
 */
export const notify = {
  success(message: string) {
    return toast.success(message);
  },
  error(message: string) {
    return toast.error(<span role="alert">{message}</span>);
  },
  /** A toast with an Undo button that stays 6 seconds; `onClose` runs when it goes away without Undo. */
  undo(message: string, handlers: { onUndo: () => void; onClose: () => void }) {
    let undone = false;
    return toast(message, {
      duration: 6000,
      action: {
        label: 'Undo',
        onClick: () => {
          undone = true;
          handlers.onUndo();
        },
      },
      onDismiss: () => {
        if (!undone) handlers.onClose();
      },
      onAutoClose: () => {
        if (!undone) handlers.onClose();
      },
    });
  },
};
