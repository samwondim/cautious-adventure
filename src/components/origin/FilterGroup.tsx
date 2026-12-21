import Link from 'next/link';
import { cn } from '@/lib/utils';

export interface FilterOption {
  value: string;
  label: string;
}

/**
 * A row of choices that writes to the URL query, so a filtered view can be bookmarked and the back button works
 * (PORT_PLAN.md 18.3.4). Server-rendered links: no script is needed. The page builds each `href`.
 */
export function FilterGroup({ label, options, current, hrefFor }: { label: string; options: FilterOption[]; current: string; hrefFor: (value: string) => string }) {
  return (
    <div role="group" aria-label={label} className="no-print flex flex-wrap items-center gap-2">
      <span className="font-display text-[11px] tracking-[0.08em] text-muted uppercase">{label}</span>
      <div className="flex flex-wrap gap-1 rounded-control border border-line p-0.5">
        {options.map((o) => {
          const selected = o.value === current;
          return (
            <Link
              key={o.value || 'all'}
              href={hrefFor(o.value)}
              scroll={false}
              aria-current={selected ? 'true' : undefined}
              className={cn(
                'press rounded-[6px] px-3 py-1 font-display text-[12px] tracking-[0.06em] uppercase',
                selected ? 'bg-hover font-semibold text-fg shadow-[inset_0_-2px_0_var(--accent)]' : 'text-muted hover:bg-hover hover:text-fg',
              )}
            >
              {o.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
