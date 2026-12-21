import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import nextConfig from '../../next.config';

const publicDir = path.join(process.cwd(), 'public');
const read = (file: string) => readFileSync(path.join(publicDir, file), 'utf8');
const PAGES = ['cashier.html', 'kds.html'];

describe('legacy cashier and kitchen pages', () => {
  it.each(PAGES)('%s loads no stylesheet, font or script from another host, and every vendor file it names exists', (page) => {
    const html = read(page);
    expect(html).not.toMatch(/(?:href|src)=["']https?:\/\//);
    expect(html).not.toMatch(/fonts\.googleapis|cdnjs|unpkg/);
    for (const [, file] of html.matchAll(/(?:href|src)="(vendor\/[^"]+)"/g)) expect(existsSync(path.join(publicDir, file!)), file).toBe(true);
  });

  it('the only remaining hotlink in the page scripts is the alert sound', () => {
    for (const file of ['cashier.js', 'kds.js']) {
      const hosts = [...read(file).matchAll(/https?:\/\/([^/'"`\s]+)/g)].map((m) => m[1]);
      expect(hosts.every((h) => h === 'assets.mixkit.co'), file).toBe(true);
    }
  });

  it('vendored font files that the stylesheets name exist', () => {
    for (const [css, dir] of [['vendor/oswald/oswald.css', 'vendor/oswald'], ['vendor/fontawesome/css/solid.min.css', 'vendor/fontawesome/css']] as const) {
      const urls = [...read(css).matchAll(/url\(([^)]+\.woff2)\)/g)].map((m) => m[1]!);
      expect(urls.length, css).toBeGreaterThan(0);
      for (const url of urls) expect(existsSync(path.join(publicDir, dir, url)), url).toBe(true);
    }
  });

  it('A14: no inline onclick carries a name or key as a string', () => {
    const js = read('cashier.js');
    expect(js).not.toMatch(/onclick="[^"]*'\$\{[^}]*(?:name|key|safeN)[^}]*\}'/);
    expect(js).toContain('data-menu-add=');
  });

  it('A17: the kitchen screen api() aborts a hung request', () => {
    const js = read('kds.js');
    expect(js).toMatch(/new AbortController\(\)/);
    expect(js).toMatch(/API_TIMEOUT_MS = 8000/);
    expect(js).toMatch(/signal: ctrl\.signal/);
  });

  it('A16: recalling a ticket is one batch request, not one request per item', () => {
    const js = read('kds.js');
    const recall = js.slice(js.indexOf('window.recallOrder'));
    expect(recall).toContain("{ order_id: orderId, ready: false }");
    expect(recall.slice(0, recall.indexOf('closeRecent()'))).not.toMatch(/for \(const i of o\.items\)/);
  });
});

describe('placeholder for the pages that return in phase 6', () => {
  it('rewrites the five legacy report, admin and backup URLs to /coming-soon', async () => {
    const rewrites = (await nextConfig.rewrites!()) as { source: string; destination: string }[];
    for (const page of ['report', 'kds_report', 'receipts_report', 'admin', 'backup']) {
      expect(rewrites).toContainEqual({ source: `/${page}.html`, destination: '/coming-soon' });
      expect(existsSync(path.join(publicDir, `${page}.html`)), `${page}.html must not be served from public/`).toBe(false);
    }
    expect(rewrites).toContainEqual({ source: '/api/:name.php', destination: '/api/legacy/:name' });
    expect(existsSync(path.join(process.cwd(), 'app/coming-soon/page.tsx'))).toBe(true);
  });
});
