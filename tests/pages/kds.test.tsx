import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import KdsPage from '../../app/kds/page';
import { KitchenTicket } from '../../src/components/screens/kds/KitchenTicket';
import type { ApiKdsOrder } from '../../src/lib/api/types';
import { makeFlash, type Ticket } from '../../src/lib/screens/kds-board';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
});
afterEach(() => app.cleanup());

describe('/kds access', () => {
  it('sends a visitor with no session to the sign-in page and back', async () => {
    expect(await redirectOf(() => KdsPage())).toBe('/login?next=%2Fkds');
  });

  it.each(['admin', 'cashier', 'kitchen'] as const)('opens for %s', async (role) => {
    await signInAs(app, `User ${role}`, role);
    const markup = await html(await KdsPage());
    const plain = text(markup);
    expect(plain).toContain('Kitchen display');
    expect(plain).toContain(`User ${role}`);
    expect(plain).toContain('Loading orders');
    for (const label of ['Recent', 'Activate sound', 'Full screen', 'Sign out']) expect(markup).toContain(label);
    expect(plain).toContain('0 open');
    // The kitchen screen shows the live indicator only when the stream is down.
    for (const word of ['Live', 'Connecting', 'Reconnecting']) expect(plain).not.toContain(word);
  });

  it('shows a waitress the Not allowed page, not the kitchen board', async () => {
    await signInAs(app, 'Netsi', 'waitress');
    const plain = text(await html(await KdsPage()));
    expect(plain).toContain('Not allowed');
    expect(plain).not.toContain('Kitchen display');
  });

  it('treats an expired session like no session', async () => {
    await signInAs(app, 'Cook', 'kitchen');
    app.advance(60 * 60 * 13);
    expect(await redirectOf(() => KdsPage())).toBe('/login?next=%2Fkds');
  });
});

const order = (extra: Partial<ApiKdsOrder> = {}): ApiKdsOrder => ({
  id: 12,
  table_no: "O'Neil 4",
  created_at: '2026-12-21T08:00:00.000Z',
  age_seconds: 125,
  waiter_name: 'Netsi',
  items: [
    { id: 1, item_name: 'Fried <Rice>', quantity: 2, kds_status: 'pending', kds_color: '#ffc107', wait_seconds: 65 },
    { id: 2, item_name: 'Steak', quantity: 1, kds_status: 'ready', kds_color: null, wait_seconds: 90 },
  ],
  ...extra,
});
const render = (ticket: Ticket, now = 0, extra: { isNew?: boolean; saving?: number[] } = {}) =>
  renderToStaticMarkup(<KitchenTicket ticket={ticket} now={now} isNew={extra.isNew ?? false} savingIds={new Set(extra.saving ?? [])} onToggle={() => undefined} />);

describe('a kitchen ticket', () => {
  it('shows the table, the timer, who sent it and one READY box per dish, with text made safe', () => {
    const markup = render({ order: order(), flash: false, fetchedAt: 0 }, 5000);
    const plain = text(markup);
    expect(plain).toContain("Table O'Neil 4");
    expect(plain).toContain('2:10'); // 125 s + 5 s since the answer
    expect(plain).toContain('Sent 11:00 \u00b7 Netsi'); // 08:00 UTC is 11:00 in Addis
    expect(markup).toContain('Fried &lt;Rice&gt;');
    expect(markup).not.toContain('<Rice>');
    expect(plain).toContain('Waiting 1:10');
    expect(plain).toContain('2x');
    expect(markup).toContain('data-lateness="normal"');
  });

  it('colours a dish with its menu colour and picks readable text; a ready dish is struck through and can be undone', () => {
    const markup = render({ order: order(), flash: false, fetchedAt: 0 });
    expect(markup).toContain('background-color:#ffc107');
    expect(markup).toContain('color:#111');
    expect(markup).toContain('aria-label="Mark ready: 2 Fried &lt;Rice&gt;"');
    expect(markup).toContain('aria-label="Ready, tap to undo: 1 Steak"');
    expect(markup).toContain('line-through');
    expect(markup).not.toContain('Waiting 1:30'); // a ready dish shows no wait
  });

  it('marks a late ticket with the word as well as the colour', () => {
    const late = text(render({ order: order({ age_seconds: 610 }), flash: false, fetchedAt: 0 }));
    expect(late).toContain('Late');
    const veryLate = render({ order: order({ age_seconds: 1300 }), flash: false, fetchedAt: 0 });
    expect(veryLate).toContain('data-lateness="very-late"');
    expect(text(veryLate)).toContain('Very late');
  });

  it('a finished ticket flashes COMPLETED with every button disabled', () => {
    const flash = makeFlash(order(), 0, 0);
    const markup = render({ order: flash.order, flash: true, fetchedAt: 0 });
    expect(text(markup)).toContain('Completed');
    expect(text(markup)).toContain('The cashier has been told.');
    expect((markup.match(/disabled=""/g) ?? []).length).toBe(2);
    expect(text(markup)).not.toContain('Waiting');
  });

  it('disables a button while its tap is being saved, and pulses a new ticket', () => {
    const markup = render({ order: order(), flash: false, fetchedAt: 0 }, 0, { saving: [1], isNew: true });
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('animate-[ticket-new');
  });
});
