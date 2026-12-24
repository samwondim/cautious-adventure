/** The staff shell as the server renders it: the sidebar for each saved choice, and who gets the search. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/app';
import { request, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import StaffLayout from '../../app/(staff)/layout';
import CashierPage from '../../app/cashier/page';
import { SIDEBAR_COOKIE } from '../../src/lib/sidebar';
import type { StaffRole } from '../../src/db/schema';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
});
afterEach(() => app.cleanup());

async function render(role: StaffRole, cookie?: string): Promise<string> {
  resetRequest();
  await signInAs(app, `User ${role} ${cookie}`, role);
  if (cookie) request.cookies.set(SIDEBAR_COOKIE, cookie);
  return html(await StaffLayout({ children: <p>page body</p> }));
}
/** The fixed sidebar only; the drawer is not rendered until it is opened. */
const aside = (markup: string) => markup.slice(markup.indexOf('<aside'), markup.indexOf('</aside>'));
const toggle = (markup: string) => /<button[^>]*aria-label="(?:Toggle sidebar|Collapse sidebar|Keep sidebar open)"[^>]*>/.exec(markup)![0];

describe('the sidebar the server renders', () => {
  it('is pinned open for the open cookie', async () => {
    const markup = aside(await render('admin', 'open'));
    expect(markup).toContain('data-sidebar="open"');
    expect(toggle(markup)).toContain('aria-label="Collapse sidebar"');
    expect(toggle(markup)).toContain('aria-expanded="true"');
  });

  it('is a rail for the collapsed cookie', async () => {
    const markup = aside(await render('admin', 'collapsed'));
    expect(markup).toContain('data-sidebar="collapsed"');
    expect(markup).not.toContain('data-peek');
    expect(toggle(markup)).toContain('aria-label="Keep sidebar open"');
    expect(toggle(markup)).toContain('aria-expanded="false"');
  });

  it('leaves the width to CSS with no cookie or a bad one, and claims no state it cannot know', async () => {
    for (const cookie of [undefined, 'sideways']) {
      const markup = aside(await render('admin', cookie));
      expect(markup).toContain('data-sidebar="auto"');
      expect(toggle(markup)).not.toContain('aria-expanded');
      expect(markup).toContain('min-[1280px]:hidden');
      expect(markup).toContain('max-[1279px]:hidden');
    }
  });

  it('keeps the name, the theme switch and sign out in every state, with no tooltips', async () => {
    for (const cookie of ['open', 'collapsed']) {
      const markup = aside(await render('cashier', cookie));
      expect(text(markup)).toContain(`User cashier ${cookie}`);
      expect(markup).toContain('aria-label="Switch to light mode"');
      expect(markup).toContain('aria-label="Sign out"');
      expect(markup).not.toContain('tooltip');
    }
  });
});

describe('the search buttons', () => {
  it.each(['admin', 'cashier'] as const)('are there for %s, with no platform hint from the server', async (role) => {
    const markup = await render(role);
    expect(markup.match(/aria-label="Search"/g)).toHaveLength(2); // the sidebar and the mobile bar
    expect(markup).not.toContain('<kbd');
    expect(await html(await CashierPage())).toContain('aria-label="Search"');
  });

  it('are not there for a waitress, on the staff pages or the cashier screen', async () => {
    expect(await render('waitress')).not.toContain('aria-label="Search"');
    expect(await html(await CashierPage())).not.toContain('aria-label="Search"');
  });
});
