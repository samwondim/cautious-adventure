import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';
import { addCompletedOrder, addOrder } from '../helpers/seed';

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

describe('/reports/daily opened on one order (from the global search)', () => {
  // 150 orders a second apart: the oldest is on the second page of 100.
  async function manyOrders(): Promise<{ oldest: number; newest: number }> {
    const made: number[] = [];
    for (let i = 0; i < 150; i++) {
      made.push(await addCompletedOrder(app, { table: `T${i}`, completedAt: new Date(Date.parse(TODAY_NOON) + i * 1000).toISOString(), pay: [['Cash', 1000]] }));
    }
    return { oldest: made[0]!, newest: made.at(-1)! };
  }
  const marked = (markup: string) => /<tr[^>]*aria-current="true"[^>]*>/.exec(markup)?.[0] ?? '';

  it('shows the page that holds it, with that row marked', async () => {
    await signInAs(app, 'Boss', 'admin');
    const { oldest, newest } = await manyOrders();
    const later = await render({ order: String(oldest) });
    expect(text(later)).toContain('Showing 101\u2013150 of 150');
    expect(marked(later)).toContain(`data-order-id="completed-${oldest}"`);
    // The order asked for wins over a page in the address.
    const first = await render({ order: String(newest), page: '2' });
    expect(text(first)).toContain('Showing 1\u2013100 of 150');
    expect(marked(first)).toContain(`data-order-id="completed-${newest}"`);
  });

  it('marks a cancelled order in the rejected list', async () => {
    await signInAs(app, 'Boss', 'admin');
    const id = await addOrder(app, { status: 'cancelled' });
    expect(marked(await render({ order: String(id) }))).toContain(`data-order-id="cancelled-${id}"`);
  });

  it('says so when the order is not in the report', async () => {
    await signInAs(app, 'Boss', 'admin');
    const markup = await render({ order: '999999' });
    expect(text(markup)).toContain('Order #999999 is not in this report.');
    expect(marked(markup)).toBe('');
  });

  it.each(['abc', '-1', '1.5', '0', '99999999999999999999', "1' OR 1=1"])('ignores the bad parameter %j', async (order) => {
    await signInAs(app, 'Boss', 'admin');
    const markup = await render({ order });
    expect(text(markup)).toContain('Daily report');
    expect(text(markup)).not.toContain('is not in this report');
  });

  it('keeps the order through sign-in', async () => {
    expect(await redirectOf(() => render({ order: '7' }))).toBe('/login?next=%2Freports%2Fdaily%3Forder%3D7');
  });
});
