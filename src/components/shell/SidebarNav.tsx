'use client';

import { BarChart3, ChefHat, ExternalLink, Flame, QrCode, Receipt, ShieldCheck, Users, Home, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { NavGroup, NavIcon, NavItem } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { SIDEBAR_LABEL, SIDEBAR_ROW } from './sidebar-classes';

const ICONS: Record<NavIcon, LucideIcon> = {
  daily: BarChart3,
  kitchen: Flame,
  receipts: Receipt,
  staff: Users,
  backups: ShieldCheck,
  qr: QrCode,
  cashier: ExternalLink,
  kds: ChefHat,
  home: Home,
};

/** `fixed` is the sidebar beside the page (a rail when collapsed); `drawer` is the one below 900px. */
export type SidebarVariant = 'fixed' | 'drawer';

function NavLink({ item, active, variant }: { item: NavItem; active: boolean; variant: SidebarVariant }) {
  const Icon = ICONS[item.icon];
  const fixed = variant === 'fixed';
  return (
    <Link
      href={item.href}
      className={cn(SIDEBAR_ROW, 'relative shrink-0', !fixed && 'px-3', active && 'bg-hover font-semibold text-fg')}
      aria-label={item.label}
      aria-current={active ? 'page' : undefined}
    >
      {active && <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded bg-accent" />}
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className={cn(fixed && SIDEBAR_LABEL)}>{item.label}</span>
    </Link>
  );
}

export function SidebarNav({ groups, footer, variant }: { groups: NavGroup[]; footer: NavItem[]; variant: SidebarVariant }) {
  const pathname = usePathname() ?? '';
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto px-2 py-3">
      {groups.map((group) => (
        <div key={group.label} className="flex flex-col gap-0.5">
          {/* Hidden only visually in the rail, so the links below it do not move when the sidebar opens. */}
          <p className={cn('px-3 pb-1 font-display text-[11px] tracking-[0.08em] whitespace-nowrap text-muted-2 uppercase', variant === 'fixed' && SIDEBAR_LABEL)}>{group.label}</p>
          {group.items.map((item) => (
            <NavLink key={item.href} item={item} active={isActive(item.href)} variant={variant} />
          ))}
        </div>
      ))}
      {footer.length > 0 && (
        <div className="mt-auto flex flex-col gap-0.5 border-t border-line-2 pt-3">
          {footer.map((item) => (
            <NavLink key={item.href} item={item} active={false} variant={variant} />
          ))}
        </div>
      )}
    </nav>
  );
}
