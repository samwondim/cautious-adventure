import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';
import { addCompletedOrder } from '../helpers/seed';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);

import DailyReportPage from '../../app/(staff)/reports/daily/page';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
});
afterEach(() => app.cleanup());

const render = async (query: Record<string, string> = {}) => html(await DailyReportPage({ searchParams: Promise.resolve(query) }));
// T0 is 2026-12-21 08:00Z, which is 11:00 in Addis.
const TODAY_NOON = '2026-12-21T09:00:00.000Z';

describe('/reports/daily access', () => {
  it('sends a visitor with no session to the login page and back, keeping the range', async () => {
    expect(await redirectOf(() => render({ start: '2026-12-01', end: '2026-12-05' }))).toBe('/login?next=%2Freports%2Fdaily%3Fstart%3D2026-12-01%26end%3D2026-12-05');
  });

  it('sends an expired session to the login page', async () => {
    await signInAs(app, 'Abel', 'cashier');
    app.advance(301);
    expect(await redirectOf(() => render())).toMatch(/^\/login\?next=/);
  });

  it.each(['admin', 'cashier'] as const)('opens for %s', async (role) => {
    await signInAs(app, `User ${role}`, role);
    const markup = text(await render());
    expect(markup).toContain('Daily report');
    expect(markup).not.toContain('Not allowed');
  });

  it('says not allowed to a waitress, and sends the kitchen account to its screen', async () => {
    await signInAs(app, 'Sara', 'waitress');
    expect(text(await render())).toContain('Not allowed');
    resetRequest();
    await signInAs(app, 'Cook', 'kitchen');
    expect(await redirectOf(() => render())).toBe('/kds');
  });
});

describe('/reports/daily page', () => {
  it('shows today in Addis time by default with the figures, in Birr', async () => {
    await signInAs(app, 'Boss', 'admin');
    await addCompletedOrder(app, { table: 'T9', completedAt: TODAY_NOON, pay: [['Cash', 125000]], tipCents: 5000, tipTo: 'Abel', items: [{ name: 'Special Kitfo', priceCents: 120000, quantity: 1 }], waiterName: 'Sara', staffName: 'Netsi' });
    await addCompletedOrder(app, { completedAt: '2026-12-20T09:00:00.000Z', pay: [['Cash', 50000]] });
    const markup = text(await render());
    expect(markup).toContain('21 Dec 2026, Addis time');
    expect(markup).toContain('1 order');
    expect(markup).toContain('1,250 Br'); // grand total
    expect(markup).toContain('1,200 Br'); // items total
    expect(markup).toContain('50 Br'); // tips
    expect(markup).toContain('Special Kitfo');
    expect(markup).toContain('T9');
    expect(markup).toContain('12:00'); // Addis time of 09:00Z
    expect(markup).toContain('Abel');
    expect(markup).toContain('+150% vs previous day'); // 1,250 Br against 500 Br the day before
  });

  it('shows the range and keeps it in the CSV link and the date fields', async () => {
    await signInAs(app, 'Boss', 'admin');
    const markup = await render({ start: '2026-12-01', end: '2026-12-05' });
    expect(text(markup)).toContain('1 Dec 2026 to 5 Dec 2026');
    expect(markup).toContain('href="/api/export_csv.php?start=2026-12-01&amp;end=2026-12-05"');
    expect(markup).toMatch(/name="start"[^>]*value="2026-12-01"|value="2026-12-01"[^>]*name="start"/);
    expect(text(markup)).toContain('previous 5 days');
  });

  it('explains a bad range and falls back to today', async () => {
    await signInAs(app, 'Boss', 'admin');
    const markup = await render({ start: '2026-12-05', end: '2026-12-01' });
    expect(markup).toContain('role="alert"');
    expect(text(markup)).toContain('Choose a valid start and end date.');
    expect(text(markup)).toContain('21 Dec 2026');
    expect(text(await render({ start: '2020-01-01', end: '2026-12-01' }))).toContain('at most 366 days');
  });

  it('filters the completed orders by payment method with the count and the amount paid with it', async () => {
    await signInAs(app, 'Boss', 'admin');
    await addCompletedOrder(app, { table: 'SPLIT', completedAt: TODAY_NOON, pay: [['Cash', 5000], ['CBE', 46000]] });
    await addCompletedOrder(app, { table: 'CASHONLY', completedAt: TODAY_NOON, pay: [['Cash', 7000]] });
    const markup = await render({ method: 'CBE' });
    expect(text(markup)).toContain('1 order paid with CBE');
    expect(text(markup)).toContain('460 Br via CBE');
    expect(markup).toContain('SPLIT');
    expect(markup).not.toContain('CASHONLY');
    expect(markup).toContain('aria-current="true"'); // the selected filter
    const none = text(await render({ method: 'Hiyaw' }));
    expect(none).toContain('No orders were paid with Hiyaw in this range.');
    expect(none).toContain('Clear the filter');
  });

  it('has one primary action, a table caption and column headers', async () => {
    await signInAs(app, 'Boss', 'admin');
    await addCompletedOrder(app, { completedAt: TODAY_NOON, pay: [['Cash', 1000]] });
    const markup = await render();
    expect(markup).toContain('Download CSV');
    expect(markup).toMatch(/<caption[^>]*>Completed orders in this range<\/caption>/);
    expect(markup).toMatch(/<th[^>]*scope="col"[^>]*>Time<\/th>/);
    expect(markup.match(/data-variant="default"/g) ?? []).toHaveLength(1);
  });

  it('works on a day with nothing, saying so in every table', async () => {
    await signInAs(app, 'Boss', 'admin');
    const markup = text(await render({ start: '2026-01-05', end: '2026-01-05' }));
    for (const line of ['No items were sold in this range.', 'No completed orders in this range.', 'No rejected orders in this range.', 'No removed items in this range.', 'No payments recorded in this range.']) expect(markup).toContain(line);
  });
});
