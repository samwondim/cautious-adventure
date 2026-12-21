import type { Trend } from '@/components/origin/MetricCard';

/** "+12% vs previous day" for the change from `previous` to `current`. With nothing before, it says so instead of dividing by zero. */
export function trendOf(current: number, previous: number, periodLabel: string): Trend {
  if (previous === 0) {
    return { direction: 'flat', text: current === 0 ? `Nothing in the ${periodLabel} either` : `Nothing in the ${periodLabel} to compare` };
  }
  const pct = Math.round(((current - previous) / previous) * 100);
  if (pct === 0) return { direction: 'flat', text: `No change vs ${periodLabel}` };
  return { direction: pct > 0 ? 'up' : 'down', text: `${pct > 0 ? '+' : ''}${pct}% vs ${periodLabel}` };
}

/** "previous day" or "previous 7 days". */
export const periodLabel = (days: number): string => (days === 1 ? 'previous day' : `previous ${days} days`);
