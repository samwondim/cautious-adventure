import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import { cn } from '@/lib/utils';

/**
 * Origin buttons: Oswald, uppercase, 13px (PORT_PLAN.md 18.3.2). One `default` (the tan primary) per page;
 * everything else is `outline` or `ghost`.
 */
const buttonVariants = cva(
  "press inline-flex shrink-0 items-center justify-center gap-2 rounded-control font-display text-[13px] font-medium tracking-[0.06em] whitespace-nowrap uppercase disabled:pointer-events-none disabled:opacity-45 aria-busy:opacity-70 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-accent text-on-accent hover:brightness-110',
        destructive: 'bg-err text-on-accent hover:brightness-110',
        outline: 'border border-line bg-transparent text-fg hover:bg-hover',
        ghost: 'text-fg hover:bg-hover',
        link: 'text-accent normal-case underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 has-[>svg]:px-3',
        xs: "h-6 gap-1 px-2 text-[11px] [&_svg:not([class*='size-'])]:size-3",
        sm: 'h-8 gap-1.5 px-3 has-[>svg]:px-2.5',
        lg: 'h-11 px-6 has-[>svg]:px-4',
        icon: 'size-9',
        'icon-sm': 'size-8',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : 'button';
  return <Comp data-slot="button" data-variant={variant} data-size={size} className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
