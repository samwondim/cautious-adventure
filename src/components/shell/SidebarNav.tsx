'use client';

import { BarChart3, ChefHat, ExternalLink, Flame, QrCode, Receipt, ShieldCheck, Users, Home, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { NavGroup, NavIcon, NavItem } from '@/lib/nav';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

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

function NavLink({ item, active, labels }: { item: NavItem; active: boolean; labels: 'always' | 'wide' }) {
  const Icon = ICONS[item.icon];
  const className = cn(
    'press relative flex h-9 items-center gap-3 rounded-control px-3 font-display text-[13px] tracking-[0.06em] uppercase',
    active ? 'bg-hover font-semibold text-fg' : 'text-muted hover:bg-hover hover:text-fg',
    labels === 'wide' && 'justify-center min-[1280px]:justify-start',
  );
  const inner = (
    <>
      {active && <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded bg-accent" />}
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className={cn(labels === 'wide' && 'hidden min-[1280px]:inline')}>{item.label}</span>
    </>
  );
  const link = item.legacy ? (
    <a href={item.href} className={className} aria-label={item.label}>
      {inner}
    </a>
  ) : (
    <Link href={item.href} className={className} aria-label={item.label} aria-current={active ? 'page' : undefined}>
      {inner}
    </Link>
  );
  if (labels === 'always') return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right" className="min-[1280px]:hidden">
        {item.label}
      </TooltipContent>
    </Tooltip>
  );
}

/** The sidebar links. `labels="wide"` is the fixed sidebar (icon rail below 1280px); `always` is the drawer. */
export function SidebarNav({ groups, footer, labels }: { groups: NavGroup[]; footer: NavItem[]; labels: 'always' | 'wide' }) {
  const pathname = usePathname() ?? '';
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  return (
    <nav aria-label="Main" className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-2 py-3">
      {groups.map((group) => (
        <div key={group.label} className="flex flex-col gap-0.5">
          <p className={cn('px-3 pb-1 font-display text-[11px] tracking-[0.08em] text-muted-2 uppercase', labels === 'wide' && 'hidden min-[1280px]:block')}>{group.label}</p>
          {group.items.map((item) => (
            <NavLink key={item.href} item={item} active={isActive(item.href)} labels={labels} />
          ))}
        </div>
      ))}
      {footer.length > 0 && (
        <div className="mt-auto flex flex-col gap-0.5 border-t border-line-2 pt-3">
          {footer.map((item) => (
            <NavLink key={item.href} item={item} active={false} labels={labels} />
          ))}
        </div>
      )}
    </nav>
  );
}
