import Link from 'next/link';
import { BarChart3, Flame, QrCode, Receipt, ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import { NotAllowed } from '@/components/shell/NotAllowed';
import { PageHeader } from '@/components/origin/PageHeader';
import { Card } from '@/components/ui/card';
import { getPageStaff } from '@/server/auth/page';

export const metadata = { title: 'Admin' };

const LINKS: { href: string; label: string; text: string; Icon: LucideIcon }[] = [
  { href: '/reports/daily', label: 'Daily report', text: 'Sales, tips and payments for a day or a range.', Icon: BarChart3 },
  { href: '/reports/kitchen', label: 'Kitchen report', text: 'What the kitchen cooked, and how it compares with sales.', Icon: Flame },
  { href: '/reports/receipts', label: 'Receipts', text: 'Payment receipt photos and bank payments without one.', Icon: Receipt },
  { href: '/admin/staff', label: 'Staff and access', text: 'Accounts, PINs and the login monitor.', Icon: Users },
  { href: '/admin/backups', label: 'Backups', text: 'Download a full backup and see the saved files.', Icon: ShieldCheck },
  { href: '/admin/qr', label: 'QR codes', text: 'Print the table QR codes, or change the key.', Icon: QrCode },
];

/** A short hub for the Super Admin: one card per page. */
export default async function AdminHub() {
  const access = await getPageStaff(['admin'], '/admin');
  if (!access.ok) return <NotAllowed role={access.staff.role} />;
  return (
    <>
      <PageHeader title="Admin" scope={`Signed in as ${access.staff.name}`} />
      <ul className="grid grid-cols-1 gap-4 min-[900px]:grid-cols-2 min-[1280px]:grid-cols-3">
        {LINKS.map(({ href, label, text, Icon }) => (
          <li key={href}>
            <Link href={href} className="block h-full rounded-card">
              <Card className="h-full gap-2 transition-colors hover:border-line">
                <Icon aria-hidden className="size-5 text-accent" />
                <p className="font-display text-[15px] font-medium tracking-[0.06em] uppercase">{label}</p>
                <p className="text-[13px] text-muted">{text}</p>
              </Card>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
