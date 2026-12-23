'use client';

import type { ReactNode } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

/**
 * A dialog of the cashier screen. It scrolls inside the window instead of running off it, and it does not close when
 * the page behind it is touched (the legacy modals closed only with their cross), so a tap beside the payment dialog
 * cannot throw away a photo or a split. Escape and the close button still work.
 */
export function ScreenDialog({
  open,
  onOpenChange,
  title,
  description,
  wide = false,
  className,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  wide?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onInteractOutside={(e) => e.preventDefault()}
        className={cn('max-h-[calc(100dvh-1.5rem)] overflow-y-auto', wide ? 'sm:max-w-[min(1300px,95vw)]' : 'sm:max-w-[460px]', className)}
      >
        <DialogHeader>
          <DialogTitle className="font-display text-lg font-medium tracking-[0.04em] uppercase">{title}</DialogTitle>
          <DialogDescription className={description ? 'text-sm text-muted' : 'sr-only'}>{description ?? title}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
