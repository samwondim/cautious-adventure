'use client';

import { Moon, Sun } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { THEME_COOKIE, parseTheme, type Theme } from '@/lib/theme';

/** Switches the theme at once and keeps it in the cookie the server reads, so the next page renders without a flash. */
export function ThemeToggle({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState<Theme>(initial);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      aria-label={`Switch to ${next} mode`}
      onClick={() => {
        const current = parseTheme(document.documentElement.getAttribute('data-theme'));
        const target: Theme = current === 'dark' ? 'light' : 'dark';
        document.documentElement.setAttribute('data-theme', target);
        document.cookie = `${THEME_COOKIE}=${target}; Path=/; Max-Age=31536000; SameSite=Lax`;
        setTheme(target);
      }}
    >
      {theme === 'dark' ? <Moon aria-hidden /> : <Sun aria-hidden />}
    </Button>
  );
}
