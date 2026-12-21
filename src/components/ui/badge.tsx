import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import { cn } from '@/lib/utils';

/** The look of a status label. Use `StatusBadge` (src/components/origin) for the status words. */
const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1.5 overflow-hidden rounded-badge border px-2 py-0.5 font-display text-[11px] font-medium tracking-[0.08em] whitespace-nowrap uppercase [&>svg]:pointer-events-none [&>svg]:size-3',
  {
    variants: {
      variant: {
        neutral: 'border-line bg-hover text-muted',
        ok: 'border-ok-line bg-ok-bg text-ok-ink',
        err: 'border-err-line bg-err-bg text-err-ink',
        warn: 'border-warn-line bg-warn-bg text-warn-ink',
        accent: 'border-line bg-hover text-accent',
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
);

function Badge({
  className,
  variant = 'neutral',
  asChild = false,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'span';
  return <Comp data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
