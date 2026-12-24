import Image from 'next/image';
import Link from 'next/link';
import { Phone } from 'lucide-react';
import { cookies } from 'next/headers';
import { formatBirr } from '@/lib/format';
import { pageAppContext } from '@/server/page-context';
import { businessProfile, formatPhone, listPublicMenu } from '@/server/domain/public-menu';
import { TABLE_COOKIE, readTableCookie } from '@/server/domain/table-session';
import { GuestRequests } from './GuestRequests';
import { MenuPhoto } from './MenuPhoto';

export const metadata = { title: 'Menu', description: 'The Origin Restaurant menu.' };

/** The public menu (replaces `index.html`). Open to anyone; a scanned table QR only adds the table label and the guest buttons. */
export default async function MenuPage() {
  const app = await pageAppContext();
  const table = await readTableCookie(app.db, (await cookies()).get(TABLE_COOKIE)?.value, app.now());
  const menu = await listPublicMenu(app.db);
  const profile = await businessProfile(app.db);

  return (
    <>
      <div className="sticky top-0 z-30 bg-accent px-2 py-2 text-center font-display text-xs font-bold tracking-[0.3em] text-on-accent uppercase" data-testid="table-tag">
        {table ? `Origin | Table ${table.table}` : 'Origin | Standby'}
      </div>

      <header className="flex items-center justify-center gap-4 px-4 pt-10 pb-5">
        <Image src="/assets/logo-icon.png" alt="" width={96} height={96} unoptimized className="h-24 w-auto" />
        <div>
          <p className="font-display text-xl tracking-[0.08em] text-accent uppercase">{profile.name}</p>
          <h1 className="font-display text-6xl leading-[0.85] font-bold text-fg">Menu</h1>
        </div>
      </header>

      {table ? (
        <GuestRequests />
      ) : (
        <p className="mx-auto mb-2 max-w-[760px] px-5 text-center text-[13px] text-muted">
          At the restaurant?{' '}
          <Link href="/scan" className="text-accent underline underline-offset-2">
            Scan the QR code on your table
          </Link>{' '}
          to call a waiter or ask for the bill.
        </p>
      )}

      <main className="mx-auto min-h-[300px] max-w-[760px] px-5">
        {menu.length === 0 && <p className="py-10 text-center text-muted">The menu is not available right now.</p>}
        {menu.map((category, index) => (
          <section key={category.name} aria-labelledby={`category-${index}`}>
            <h2 id={`category-${index}`} className="mt-11 mb-4 flex items-center gap-3 font-display text-3xl tracking-[0.02em] text-accent uppercase after:h-px after:flex-1 after:bg-line">
              {category.name}
            </h2>
            <ul className="flex flex-col gap-4">
              {category.items.map((item) => {
                const head = (
                  <>
                    <span className="min-w-0 flex-1 text-xl font-bold tracking-[0.02em] text-fg uppercase [overflow-wrap:anywhere]">{item.name}</span>
                    <span className="shrink-0 font-display text-xl font-bold text-accent tabular-nums">{formatBirr(item.priceCents)}</span>
                  </>
                );
                const hasBody = Boolean(item.description || item.imageUrl);
                return (
                  <li key={item.id}>
                    {hasBody ? (
                      // One open dish at a time within a category (the `name` attribute groups the details elements).
                      <details name={`category-${index}`} className="group overflow-hidden rounded-card border border-line-2 bg-card open:border-accent">
                        <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-4 [&::-webkit-details-marker]:hidden">
                          {head}
                          <span aria-hidden className="text-accent transition-transform group-open:rotate-180">
                            &#9662;
                          </span>
                        </summary>
                        <div className="flex flex-col gap-4 px-5 pt-1 pb-5 sm:flex-row sm:items-start">
                          {item.imageUrl && <MenuPhoto src={item.imageUrl} name={item.name} />}
                          {item.description && <p className="min-w-0 flex-1 text-base leading-relaxed text-muted [overflow-wrap:anywhere]">{item.description}</p>}
                        </div>
                      </details>
                    ) : (
                      <div className="flex items-center gap-3 rounded-card border border-line-2 bg-card px-5 py-4">{head}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </main>

      <footer className="mt-16 flex flex-col items-center gap-3 px-4 pt-8 pb-14 text-center text-sm text-muted">
        {(profile.tiktok || profile.instagram) && (
          <ul className="flex gap-4">
            {profile.tiktok && (
              <li>
                <a href={profile.tiktok} target="_blank" rel="noopener noreferrer" className="rounded-control px-2 py-1 text-fg hover:text-accent">
                  TikTok
                </a>
              </li>
            )}
            {profile.instagram && (
              <li>
                <a href={profile.instagram} target="_blank" rel="noopener noreferrer" className="rounded-control px-2 py-1 text-fg hover:text-accent">
                  Instagram
                </a>
              </li>
            )}
          </ul>
        )}
        {profile.phones.length > 0 && (
          <ul className="flex flex-wrap justify-center gap-x-6 gap-y-1">
            {profile.phones.map((phone) => (
              <li key={phone}>
                <a href={`tel:${phone}`} className="inline-flex items-center gap-1.5 rounded-control px-2 py-1 text-fg hover:text-accent">
                  <Phone aria-hidden className="size-3.5" />
                  {formatPhone(phone)}
                </a>
              </li>
            ))}
          </ul>
        )}
        <p>
          &copy; {new Date(app.now().getTime() + 3 * 3600_000).getUTCFullYear()} {profile.name}
          {profile.city ? ` | ${profile.city}` : ''}
        </p>
      </footer>
    </>
  );
}
