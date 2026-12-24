'use client';

import { Search } from 'lucide-react';
import type { MouseEvent } from 'react';
import { SIDEBAR_LABEL, SIDEBAR_ROW } from '@/components/shell/sidebar-classes';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useSearch, type SearchControl } from './SearchProvider';

/** A mouse press must not move focus here, or closing the search would leave the collapsed sidebar open on it. */
const keepFocus = (e: MouseEvent) => e.preventDefault();

function buttonProps(search: SearchControl) {
  return {
    type: 'button' as const,
    'aria-label': 'Search',
    'aria-haspopup': 'dialog' as const,
    'aria-keyshortcuts': search.mac === null ? undefined : search.mac ? 'Meta+K' : 'Control+K',
    onMouseDown: keepFocus,
    onClick: search.openSearch,
  };
}

/** The search row of the sidebar, with the keys of this platform. Its icon is what the rail shows. */
export function SidebarSearchButton() {
  const search = useSearch();
  if (!search) return null;
  return (
    <div className="shrink-0 px-2 pt-3">
      <button {...buttonProps(search)} className={cn(SIDEBAR_ROW, 'border border-line-2')}>
        {/* The border takes 1px of the padding, so the icon stays in line with the ones below. */}
        <Search aria-hidden className="-ml-px size-4 shrink-0" />
        <span className={cn('flex-1', SIDEBAR_LABEL)}>Search</span>
        {search.mac !== null && <kbd className={cn('-mr-2 rounded-badge border border-line px-1.5 font-sans text-[11px] tracking-normal normal-case', SIDEBAR_LABEL)}>{search.mac ? '\u2318K' : 'Ctrl K'}</kbd>}
      </button>
    </div>
  );
}

/** The search button of the mobile bar and the cashier screen's header. */
export function SearchIconButton({ className, variant = 'ghost' }: { className?: string; variant?: 'ghost' | 'outline' }) {
  const search = useSearch();
  if (!search) return null;
  return (
    <Button {...buttonProps(search)} variant={variant} size={variant === 'outline' ? 'icon' : 'icon-sm'} className={cn(variant === 'outline' && 'size-11', className)}>
      <Search aria-hidden />
    </Button>
  );
}
