import { existsSync, readdirSync, readFileSync } from 'node:fs';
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

describe('a session started elsewhere opens the legacy screens', () => {
  it('the cashier screen asks whoami on load and sends the kitchen account to its own screen', () => {
    const page = read('cashier.js');
    const resume = page.slice(page.indexOf('(async function resumeSession()'));
    expect(resume).toContain("apiGet('api/whoami.php')");
    expect(resume).toContain("location.replace('kds.html')");
    expect(resume.indexOf('enterApp(data)')).toBeGreaterThan(-1);
  });

  it('the kitchen screen shows the signed-in name and keeps waitresses at its login', () => {
    const boot = read('kds.js').slice(read('kds.js').indexOf('(async function boot()'));
    expect(boot).toContain("api('api/whoami.php')");
    expect(boot).toContain("data.role !== 'waitress'");
    expect(boot).toContain('data.name');
    expect(boot).not.toContain("'staff'");
  });
});

describe('error messages on the cashier page', () => {
  /**
   * Codes only the staff pages (staff management) and the public menu (guest requests) can receive.
   * Their messages are in src/lib/error-messages.ts, which tests/unit/error-messages.test.ts checks. Add such codes here, not to cashier.js.
   */
  const OTHER_PAGES_ONLY = ['cannot_delete_admin', 'cannot_edit_self', 'invalid_role', 'name_in_use', 'name_required', 'pin_required', 'request_already_open', 'request_cooldown', 'too_many_requests'];

  const serverCodes = (): string[] => {
    const codes = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.ts')) {
          const src = readFileSync(full, 'utf8');
          for (const m of src.matchAll(/(?:DomainError|jsonError)\('([a-z_]+)'|error: '([a-z_]+)'/g)) codes.add((m[1] ?? m[2])!);
        }
      }
    };
    walk(path.join(process.cwd(), 'src/server'));
    return [...codes].sort();
  };

  it('finds the server error codes it checks', () => {
    expect(serverCodes()).toEqual(expect.arrayContaining(['payment_mismatch', 'table_in_use', 'not_authenticated']));
  });

  it('has a friendly message for every error code the server can send it', () => {
    const page = read('cashier.js');
    const map = page.slice(page.indexOf('const USER_FRIENDLY_ERRORS = {'), page.indexOf('};', page.indexOf('const USER_FRIENDLY_ERRORS = {')));
    const handledElsewhere = ['invalid_login', 'username_and_pin_required']; // the login form has its own messages
    const missing = serverCodes().filter((code) => !OTHER_PAGES_ONLY.includes(code) && !handledElsewhere.includes(code) && !map.includes(`${code}:`));
    expect(missing).toEqual([]);
    for (const code of handledElsewhere) expect(page).toContain(code);
  });

  it('checks the CSV date range before leaving the page', () => {
    const page = read('cashier.js');
    const download = page.slice(page.indexOf('window.downloadReport'), page.indexOf('window.viewFullReport'));
    expect(download).toContain('range_too_long');
    expect(download.indexOf('range_too_long')).toBeLessThan(download.indexOf('window.location.href'));
  });
});

describe('legacy URLs of the phase 6 pages', () => {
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
    for (const page of ['index.html', 'lock.html']) expect(existsSync(path.join(publicDir, page)), `${page} must not be served from public/`).toBe(false);
    expect(rewrites).toContainEqual({ source: '/api/:name.php', destination: '/api/legacy/:name' });
    expect(rewrites.some((r) => r.destination === '/coming-soon')).toBe(false);
    expect(existsSync(path.join(process.cwd(), 'app/coming-soon'))).toBe(false);
  });
});
