import { cookies } from 'next/headers';
import type { Metadata } from 'next';
import { NotAllowed } from '@/components/shell/NotAllowed';
import { KdsScreen } from '@/components/screens/kds/KdsScreen';
import { THEME_COOKIE, parseTheme } from '@/lib/theme';
import { getPageStaff } from '@/server/auth/page';

export const metadata: Metadata = { title: 'Kitchen display', robots: { index: false } };

/** The kitchen screen (PORT_PLAN.md 20.3): admin, cashier and kitchen. A waitress gets the "Not allowed" page. */
export default async function KdsPage() {
  const access = await getPageStaff(['admin', 'cashier', 'kitchen'], '/kds');
  if (!access.ok) {
    return (
      <main className="mx-auto min-h-screen max-w-xl bg-page p-6">
        <NotAllowed role={access.staff.role} />
      </main>
    );
  }
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return <KdsScreen staffName={access.staff.name} theme={theme} />;
}
