import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { roleHome } from '@/lib/safe-next';
import type { StaffRole } from '@/db/schema';

/** What a signed-in person sees on a page their role may not open. */
export function NotAllowed({ role }: { role: StaffRole }) {
  const home = roleHome(role);
  return (
    <Card className="mx-auto mt-10 max-w-md items-center gap-3 p-8 text-center" data-testid="not-allowed">
      <ShieldAlert aria-hidden className="size-8 text-warn" />
      <h1 className="font-display text-[22px] font-semibold tracking-[0.02em] uppercase">Not allowed</h1>
      <p className="text-sm text-muted">Your account can&apos;t open this page. Ask the Super Admin if you need access.</p>
      {home.endsWith('.html') ? (
        <a href={home} className="text-sm text-accent underline underline-offset-2">
          Go to your screen
        </a>
      ) : (
        <Link href={home} className="text-sm text-accent underline underline-offset-2">
          Go to your page
        </Link>
      )}
    </Card>
  );
}
