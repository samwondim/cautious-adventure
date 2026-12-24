'use client';

import { Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { THEME_COOKIE, parseTheme, type Theme } from '@/lib/theme';
import { SIDEBAR_LABEL, SIDEBAR_ROW } from './sidebar-classes';

/**
 * Switches the theme at once and keeps it in the cookie the server reads, so the next page renders without a flash.
 * `row` is its form in the sidebar: a labelled line instead of an icon button.
 */
export function ThemeToggle({ initial, row = false }: { initial: Theme; row?: boolean }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  function toggle() {
    const current = parseTheme(document.documentElement.getAttribute('data-theme'));
    const target: Theme = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', target);
    document.cookie = `${THEME_COOKIE}=${target}; Path=/; Max-Age=31536000; SameSite=Lax`;
    setTheme(target);
  }
  const label = `Switch to ${next} mode`;
  const icon = theme === 'dark' ? <Moon aria-hidden className="size-4 shrink-0" /> : <Sun aria-hidden className="size-4 shrink-0" />;
  if (row) {
    return (
      <button type="button" className={SIDEBAR_ROW} aria-label={label} onClick={toggle}>
        {icon}
        <span className={SIDEBAR_LABEL}>{next} mode</span>
      </button>
    );
  }
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={toggle}>
      {icon}
    </Button>
  );
}
