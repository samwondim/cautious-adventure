import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';
import { navFor } from '../../src/lib/nav';
import { roleHome, safeNext } from '../../src/lib/safe-next';

describe('the cashier and kitchen screens are React routes', () => {
  it('redirects the legacy .html URLs permanently', async () => {
    const redirects = (await nextConfig.redirects!()) as { source: string; destination: string; permanent: boolean }[];
    expect(redirects).toContainEqual({ source: '/cashier.html', destination: '/cashier', permanent: true });
    expect(redirects).toContainEqual({ source: '/kds.html', destination: '/kds', permanent: true });
  });

  it('lands each role on its screen after signing in', () => {
    expect(roleHome('admin')).toBe('/admin');
    expect(roleHome('cashier')).toBe('/cashier');
    expect(roleHome('waitress')).toBe('/cashier');
    expect(roleHome('kitchen')).toBe('/kds');
  });

  it('follows a next value that points at a screen, and still refuses an outside one', () => {
    expect(safeNext('/cashier')).toBe('/cashier');
    expect(safeNext('/kds')).toBe('/kds');
    expect(safeNext('//evil.example/cashier')).toBeNull();
  });

  it('the sidebar footer opens the new pages with normal links', () => {
    const { footer } = navFor('admin');
    expect(footer.map((i) => [i.label, i.href])).toEqual([['Open cashier', '/cashier'], ['Open kitchen screen', '/kds']]);
    expect(navFor('cashier').footer.map((i) => i.href)).toEqual(['/cashier']);
    expect(navFor('waitress').footer).toEqual([]);
    expect(navFor('kitchen').groups).toEqual([]);
  });
});

describe('the legacy pages are gone from public/', () => {
  const publicDir = path.join(process.cwd(), 'public');

  it('serves no cashier or kitchen page, script or vendor copy, and loads nothing from another host', () => {
    for (const file of ['cashier.html', 'cashier.js', 'kds.html', 'kds.js', 'vendor']) expect(existsSync(path.join(publicDir, file)), file).toBe(false);
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    for (const file of walk(publicDir).filter((f) => /\.(html|js|css|svg)$/.test(f))) expect(readFileSync(file, 'utf8'), file).not.toMatch(/(?:href|src)=["']https?:\/\//);
  });

  it('keeps what the React pages use: the logos and the four payment pictures named in the payment_methods setting', async () => {
    const { DEFAULT_SETTINGS } = await import('../../src/server/import/defaults');
    for (const file of ['assets/logo.jpg', 'assets/logo-icon.png']) expect(existsSync(path.join(publicDir, file)), file).toBe(true);
    for (const m of DEFAULT_SETTINGS.payment_methods as { icon: string }[]) expect(existsSync(path.join(publicDir, m.icon)), m.icon).toBe(true);
  });

  it('rewrites each legacy report, admin and backup URL to its page, and no placeholder is left', async () => {
    const rewrites = (await nextConfig.rewrites!()) as { source: string; destination: string }[];
    const pages: Record<string, string> = {
      report: '/reports/daily',
      kds_report: '/reports/kitchen',
      receipts_report: '/reports/receipts',
      admin: '/admin/staff',
      backup: '/admin/backups',
    };
    for (const [page, destination] of Object.entries(pages)) {
      expect(rewrites).toContainEqual({ source: `/${page}.html`, destination });
      expect(existsSync(path.join(publicDir, `${page}.html`)), `${page}.html must not be served from public/`).toBe(false);
    }
    expect(rewrites).toContainEqual({ source: '/index.html', destination: '/menu' });
    expect(rewrites).toContainEqual({ source: '/lock.html', destination: '/scan' });
    expect(rewrites).toContainEqual({ source: '/api/:name.php', destination: '/api/legacy/:name' });
    expect(rewrites.some((r) => r.destination === '/coming-soon')).toBe(false);
  });
});

describe('the code of the two screens', () => {
  const dirs = ['src/components/screens', 'src/lib/screens', 'src/lib/api', 'app/cashier', 'app/kds'];
  const sources = (): { file: string; src: string }[] => {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    return dirs.flatMap((d) => walk(path.join(process.cwd(), d))).filter((f) => /\.tsx?$/.test(f)).map((file) => ({ file: path.relative(process.cwd(), file), src: readFileSync(file, 'utf8') }));
  };

  it('finds its sources', () => {
    expect(sources().length).toBeGreaterThan(25);
  });

  it('loads nothing from another host: no URL with a host, so no hotlinked sound, font or script (A12)', () => {
    for (const { file, src } of sources()) expect(src, file).not.toMatch(/https?:\/\/(?!localhost)/);
  });

  it('never uses alert, confirm or prompt, and never builds HTML from strings (A13, 18.3)', () => {
    for (const { file, src } of sources()) {
      expect(src, file).not.toMatch(/\b(?:window\.)?(?:alert|confirm|prompt)\(/);
      expect(src, file).not.toMatch(/dangerouslySetInnerHTML|innerHTML|\bonclick=/);
    }
  });

  it('has no emoji and no exclamation mark in what it says to people (18.3.6)', () => {
    for (const { file, src } of sources()) {
      expect(src, file).not.toMatch(/\p{Extended_Pictographic}/u);
      // an exclamation mark inside a string or JSX text, not the `!` operator or `!==`
      expect(src.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''), file).not.toMatch(/['"`>][^'"`<>{}\n]*[A-Za-z]!['"`<\s]/);
    }
  });
});
