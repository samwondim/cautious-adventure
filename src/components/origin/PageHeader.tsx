import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export interface Crumb {
  label: string;
  href?: string;
}

/**
 * The top of every staff page (PORT_PLAN.md 18.3.4): breadcrumbs, one title, a one-line scope in muted text,
 * and the actions on the right. At most one action is the primary button.
 */
export function PageHeader({ breadcrumbs, title, scope, actions }: { breadcrumbs?: Crumb[]; title: string; scope?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-[22px] flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="no-print mb-1.5">
            <ol className="flex flex-wrap items-center gap-1 font-display text-[11px] tracking-[0.08em] text-muted uppercase">
              {breadcrumbs.map((c, i) => (
                <li key={c.label} className="flex items-center gap-1">
                  {i > 0 && <ChevronRight aria-hidden className="size-3" />}
                  {c.href ? (
                    <Link href={c.href} className="rounded-badge hover:text-accent">
                      {c.label}
                    </Link>
                  ) : (
                    <span aria-current="page">{c.label}</span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <h1 className="font-display text-[26px] leading-tight font-semibold tracking-[0.02em] text-fg uppercase">{title}</h1>
        {scope && <p className="mt-1 text-[13px] text-muted">{scope}</p>}
      </div>
      {actions && <div className="no-print flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}
