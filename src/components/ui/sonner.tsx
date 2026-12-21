'use client';

import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from 'lucide-react';
import { Toaster as Sonner, type ToasterProps } from 'sonner';

/**
 * Toasts (PORT_PLAN.md 18.3.5): bottom-right, at most three, 4 s, pause on hover. Sonner announces them through a
 * live region; errors are rendered as `role="alert"` by `notify.error` in `src/components/origin/notify.ts`.
 */
function Toaster({ theme, ...props }: ToasterProps) {
  return (
    <Sonner
      theme={theme}
      position="bottom-right"
      visibleToasts={3}
      duration={4000}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4 text-ok" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4 text-warn" />,
        error: <OctagonXIcon className="size-4 text-err" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      toastOptions={{
        classNames: {
          toast: '!rounded-card !border !border-line !bg-card !text-fg !shadow-card !font-sans !text-sm',
          description: '!text-muted',
          actionButton: '!bg-accent !text-on-accent !font-display !uppercase !tracking-wider',
          cancelButton: '!bg-hover !text-fg',
        },
      }}
      {...props}
    />
  );
}

export { Toaster };
