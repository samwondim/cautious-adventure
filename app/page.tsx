import { redirect } from 'next/navigation';
import { roleHome } from '@/lib/safe-next';
import { getSessionStaff } from '@/server/auth/page';

export const metadata = { robots: { index: false } };

/** Role-aware start page: cashier and waitress to the cashier screen, kitchen to its screen, admin to the hub. */
export default async function Home() {
  const staff = await getSessionStaff();
  if (!staff) redirect('/login');
  redirect(roleHome(staff.role));
}
