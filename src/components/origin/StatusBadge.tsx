import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export type Status = 'ok' | 'err' | 'warn' | 'neutral';

const DOT: Record<Status, string> = { ok: 'bg-ok', err: 'bg-err', warn: 'bg-warn', neutral: 'bg-muted-2' };

/** Status is always a word with a coloured dot, never colour or an icon alone (PORT_PLAN.md 18.3.3). */
export function StatusBadge({ status, children, className }: { status: Status; children: string; className?: string }) {
  return (
    <Badge variant={status} className={cn(className)}>
      <span aria-hidden className={cn('size-1.5 rounded-full', DOT[status])} />
      {children}
    </Badge>
  );
}
