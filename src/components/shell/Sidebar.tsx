import Image from 'next/image';
import { LogOut } from 'lucide-react';
import { logoutAction } from '@/server/actions/session';
import { SidebarSearchButton } from '@/components/search/SearchButton';
import { Button } from '@/components/ui/button';
import { navFor, ROLE_LABEL } from '@/lib/nav';
import type { Theme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import type { SessionStaff } from '@/server/auth/sessions';
import { SIDEBAR_LABEL, SIDEBAR_ROW } from './sidebar-classes';
import { SidebarToggle } from './SidebarFrame';
import { SidebarNav, type SidebarVariant } from './SidebarNav';
import { ThemeToggle } from './ThemeToggle';

/**
 * The spine (PORT_PLAN.md 18.3.1): navigation, the signed-in person and the theme switch. `fixed` is the inside of the
 * sidebar beside the page (`SidebarFrame` sets its width); `drawer` is the content of the drawer below 900px.
 */
export function SidebarContent({ staff, theme, variant }: { staff: SessionStaff; theme: Theme; variant: SidebarVariant }) {
  const { groups, footer } = navFor(staff.role);
  const fixed = variant === 'fixed';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-14 shrink-0 items-center gap-3 border-b border-line-2 px-4">
        <span className="flex w-8 shrink-0 justify-center">
          <Image src="/assets/logo-icon.png" alt="" width={28} height={28} unoptimized className="logo-on-surface h-7 w-auto" />
        </span>
        <span className={cn('font-display text-[15px] font-semibold tracking-[0.08em] uppercase', fixed && SIDEBAR_LABEL)}>Origin</span>
      </div>
      {fixed && <SidebarSearchButton />}
      <SidebarNav groups={groups} footer={footer} variant={variant} />
      {fixed ? (
        <div className="flex shrink-0 flex-col gap-0.5 border-t border-line-2 px-2 py-3">
          <SidebarToggle />
          <div className="flex h-10 items-center gap-3 overflow-hidden px-3.5" title={`${staff.name}, ${ROLE_LABEL[staff.role]}`}>
            <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full border border-line bg-hover text-[11px] font-semibold uppercase">
              {Array.from(staff.name)[0]}
            </span>
            <span className={cn('min-w-0 flex-1', SIDEBAR_LABEL)}>
              <span className="block truncate text-[13px] leading-tight font-semibold">{staff.name}</span>
              <span className="block truncate font-display text-[11px] leading-tight tracking-[0.08em] text-muted uppercase">{ROLE_LABEL[staff.role]}</span>
            </span>
          </div>
          <ThemeToggle initial={theme} row />
          <form action={logoutAction}>
            <button type="submit" className={SIDEBAR_ROW} aria-label="Sign out">
              <LogOut aria-hidden className="size-4 shrink-0" />
              <span className={SIDEBAR_LABEL}>Sign out</span>
            </button>
          </form>
        </div>
      ) : (
        <div className="flex shrink-0 items-center gap-2 border-t border-line-2 p-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-semibold">{staff.name}</p>
            <p className="font-display text-[11px] tracking-[0.08em] text-muted uppercase">{ROLE_LABEL[staff.role]}</p>
          </div>
          <ThemeToggle initial={theme} />
          <form action={logoutAction}>
            <Button type="submit" variant="ghost" size="icon-sm" aria-label="Sign out">
              <LogOut aria-hidden />
            </Button>
          </form>
        </div>
      )}
    </div>
  );
}
