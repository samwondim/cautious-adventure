import * as React from 'react';
import { cn } from '@/lib/utils';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'min-h-24 w-full rounded-control border border-line bg-card px-3 py-2 text-sm text-fg transition-colors placeholder:text-muted-2 hover:border-muted-2 disabled:pointer-events-none disabled:opacity-45 aria-invalid:border-err',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
