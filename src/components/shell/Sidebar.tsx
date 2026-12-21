import Image from 'next/image';
import { LogOut } from 'lucide-react';
import { logoutAction } from '@/server/actions/session';
import { Button } from '@/components/ui/button';
import { navFor, ROLE_LABEL } from '@/lib/nav';
import type { Theme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import type { SessionStaff } from '@/server/auth/sessions';
import { SidebarNav } from './SidebarNav';
import { ThemeToggle } from './ThemeToggle';

/**
 * The fixed spine (PORT_PLAN.md 18.3.1): navigation, the signed-in person and the theme switch. 232px wide, a 64px
 * icon rail below 1280px (`labels="wide"`), and the content of the tablet drawer (`labels="always"`).
 */
export function SidebarContent({ staff, theme, labels }: { staff: SessionStaff; theme: Theme; labels: 'always' | 'wide' }) {
  const { groups, footer } = navFor(staff.role);
  const wide = labels === 'wide';
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={cn('flex h-14 shrink-0 items-center gap-3 border-b border-line-2 px-4', wide && 'justify-center min-[1280px]:justify-start')}>
        <Image src="/assets/logo-icon.png" alt="" width={28} height={28} unoptimized className="logo-on-surface h-7 w-auto shrink-0" />
        <span className={cn('font-display text-[15px] font-semibold tracking-[0.08em] uppercase', wide && 'hidden min-[1280px]:inline')}>Origin</span>
      </div>
      <SidebarNav groups={groups} footer={footer} labels={labels} />
      <div className={cn('flex shrink-0 items-center gap-2 border-t border-line-2 p-3', wide && 'flex-col min-[1280px]:flex-row')}>
        <div className={cn('min-w-0 flex-1', wide && 'hidden min-[1280px]:block')}>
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
    </div>
  );
}
