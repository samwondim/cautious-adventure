import * as React from 'react';
import { cn } from '@/lib/utils';

function Input({ className, type, ...props }: React.ComponentProps<'input'>) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        'h-9 w-full min-w-0 rounded-control border border-line bg-card px-3 text-sm text-fg transition-colors placeholder:text-muted-2 hover:border-muted-2 disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-err',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
