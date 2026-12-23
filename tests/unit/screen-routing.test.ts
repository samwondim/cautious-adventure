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
