import Image from 'next/image';
import { redirect } from 'next/navigation';
import { Card } from '@/components/ui/card';
import { roleHome, safeNext } from '@/lib/safe-next';
import { getSessionStaff } from '@/server/auth/page';
import { LoginForm } from './LoginForm';

export const metadata = { title: 'Sign in', robots: { index: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next: rawNext } = await searchParams;
  const next = safeNext(Array.isArray(rawNext) ? rawNext[0] : rawNext);
  const staff = await getSessionStaff();
  if (staff) redirect(staff.role === 'kitchen' ? roleHome('kitchen') : (next ?? roleHome(staff.role)));
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-sm gap-6 p-7">
        <div className="flex flex-col items-center gap-3 text-center">
          <Image src="/assets/logo-icon.png" alt="" width={56} height={56} unoptimized className="logo-on-surface h-14 w-auto" />
          <h1 className="font-display text-[26px] leading-tight font-semibold tracking-[0.02em] uppercase">Sign in</h1>
          <p className="text-[13px] text-muted">Use the name and PIN you use on the cashier screen.</p>
        </div>
        <LoginForm next={next} />
      </Card>
    </main>
  );
}
