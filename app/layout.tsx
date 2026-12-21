import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { ThemeBootstrap } from '@/components/shell/ThemeBootstrap';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { THEME_COOKIE, parseTheme } from '@/lib/theme';
import './globals.css';

// Oswald for labels and headings, self-hosted from the npm package (PORT_PLAN.md 18.3.2). Body text is the system sans.
const oswald = localFont({
  src: [
    { path: '../node_modules/@fontsource/oswald/files/oswald-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: '../node_modules/@fontsource/oswald/files/oswald-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: '../node_modules/@fontsource/oswald/files/oswald-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-oswald',
  display: 'swap',
});

export const metadata: Metadata = { title: { default: 'Origin Restaurant', template: '%s | Origin' } };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const saved = (await cookies()).get(THEME_COOKIE)?.value;
  const theme = parseTheme(saved);
  return (
    // suppressHydrationWarning: the bootstrap script or the theme toggle may change data-theme before React hydrates.
    <html lang="en" data-theme={theme} className={oswald.variable} suppressHydrationWarning>
      <head>{saved === undefined && <ThemeBootstrap />}</head>
      <body>
        <TooltipProvider delayDuration={200}>{children}</TooltipProvider>
        <Toaster theme={theme} />
      </body>
    </html>
  );
}
