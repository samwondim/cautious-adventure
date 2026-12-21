import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';

export type Trend = { direction: 'up' | 'down' | 'flat'; text: string };

/**
 * One figure with its context (PORT_PLAN.md 18.3.4): a kicker label, the value in tabular figures, and a line
 * of context such as "+12% vs previous day". Only the arrow takes the up or down colour.
 */
export function MetricCard({ label, value, context, trend, tone }: { label: string; value: ReactNode; context?: ReactNode; trend?: Trend; tone?: 'warn' | 'err' }) {
  const Arrow = trend?.direction === 'up' ? ArrowUpRight : trend?.direction === 'down' ? ArrowDownRight : ArrowRight;
  return (
    <Card className="gap-1.5">
      <p className="font-display text-[12px] font-medium tracking-[0.08em] text-muted uppercase">{label}</p>
      <p className={cn('text-[26px] leading-tight font-bold tabular-nums', tone === 'warn' && 'text-warn', tone === 'err' && 'text-err')}>{value}</p>
      {trend ? (
        <p className="flex items-center gap-1 text-[12px] text-muted">
          <Arrow aria-hidden className={cn('size-3.5', trend.direction === 'up' && 'text-ok', trend.direction === 'down' && 'text-err')} />
          <span>{trend.text}</span>
        </p>
      ) : (
        context && <p className="text-[12px] text-muted">{context}</p>
      )}
    </Card>
  );
}

export function MetricGrid({ children }: { children: ReactNode }) {
  return <div className="mb-[22px] grid grid-cols-2 gap-4 min-[900px]:grid-cols-4">{children}</div>;
}
