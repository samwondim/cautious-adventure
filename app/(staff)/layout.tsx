import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { MobileBar } from '@/components/shell/MobileBar';
import { SidebarContent } from '@/components/shell/Sidebar';
import { THEME_COOKIE, parseTheme } from '@/lib/theme';
import { getSessionStaff } from '@/server/auth/page';

/**
 * The shell of every staff page. It only draws the sidebar for a signed-in person; the access decision is made by
 * each page with `getPageStaff`, where the data is read (so a page never relies on this layout to keep people out).
 */
export default async function StaffLayout({ children }: { children: ReactNode }) {
  const staff = await getSessionStaff();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  if (!staff || staff.role === 'kitchen') return <>{children}</>;
  return (
    <div className="min-h-screen min-[900px]:flex">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-control focus:bg-accent focus:px-3 focus:py-2 focus:text-on-accent">
        Skip to content
      </a>
      <aside className="no-print sticky top-0 hidden h-screen w-16 shrink-0 border-r border-line-2 bg-card min-[900px]:block min-[1280px]:w-[232px]">
        <SidebarContent staff={staff} theme={theme} labels="wide" />
      </aside>
      <MobileBar>
        <SidebarContent staff={staff} theme={theme} labels="always" />
      </MobileBar>
      <main id="main" className="mx-auto min-w-0 w-full max-w-[1280px] flex-1 px-[22px] pt-[34px] pb-12 max-[899px]:pt-6">
        {children}
      </main>
    </div>
  );
}
