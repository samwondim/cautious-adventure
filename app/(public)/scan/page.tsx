import Image from 'next/image';
import Link from 'next/link';
import { param } from '@/lib/query';
import { SCAN_PROBLEMS } from '@/lib/scan-link';
import { Scanner } from './Scanner';

export const metadata = { title: 'Scan your table', robots: { index: false } };

/** The QR gate (replaces `lock.html`). For a guest whose camera app could not open the table link. */
export default async function ScanPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const problem = SCAN_PROBLEMS[param((await searchParams).problem)];
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center gap-5 px-5 py-10 text-center">
      <Image src="/assets/logo.jpg" alt="Origin Restaurant" width={70} height={70} unoptimized className="rounded-card" />
      <h1 className="font-display text-3xl font-semibold tracking-[0.04em] uppercase">Scan your table</h1>
      <p className="text-sm text-muted">
        Scan the <strong className="text-fg">Origin QR code</strong> on your table to call a waiter or ask for the bill. The menu is open to everyone.
      </p>
      {problem && (
        <p role="alert" className="rounded-control border border-err-line bg-err-bg px-3 py-2 text-[13px] text-err-ink">
          {problem}
        </p>
      )}
      <Scanner />
      <Link href="/menu" className="rounded-control px-3 py-2 font-display text-[13px] tracking-[0.06em] text-accent uppercase underline underline-offset-4">
        View the menu
      </Link>
    </main>
  );
}
