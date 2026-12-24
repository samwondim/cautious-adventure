import { cookies } from 'next/headers';
import type { Metadata } from 'next';
import { NotAllowed } from '@/components/shell/NotAllowed';
import { CashierScreen } from '@/components/screens/cashier/CashierScreen';
import { SearchProvider } from '@/components/search/SearchProvider';
import { addisToday } from '@/lib/screens/report-range';
import { THEME_COOKIE, parseTheme } from '@/lib/theme';
import { getPageStaff } from '@/server/auth/page';
import { pageAppContext } from '@/server/page-context';
import { configV1 } from '@/server/v1/read-models';

export const metadata: Metadata = { title: 'Cashier', robots: { index: false } };

/** The cashier screen (PORT_PLAN.md 20.4): admin, cashier and waitress. The kitchen account is sent to `/kds`. */
export default async function CashierPage() {
  const access = await getPageStaff(['admin', 'cashier', 'waitress'], '/cashier');
  if (!access.ok) {
    return (
      <main className="mx-auto min-h-screen max-w-xl bg-page p-6">
        <NotAllowed role={access.staff.role} />
      </main>
    );
  }
  const app = await pageAppContext();
  const { staff } = access;
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <SearchProvider role={staff.role}>
      <CashierScreen staff={{ id: staff.id, name: staff.name, role: staff.role as 'admin' | 'cashier' | 'waitress' }} config={await configV1(app)} theme={theme} today={addisToday(app.now())} />
    </SearchProvider>
  );
}
