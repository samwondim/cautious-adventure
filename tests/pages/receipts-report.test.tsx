import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';
import { addCompletedOrder, addReceipt } from '../helpers/seed';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);

import ReceiptsReportPage from '../../app/(staff)/reports/receipts/page';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
});
afterEach(() => app.cleanup());

const render = async (query: Record<string, string> = {}) => html(await ReceiptsReportPage({ searchParams: Promise.resolve(query) }));
const TODAY = '2026-12-21T07:00:00.000Z';

describe('/reports/receipts', () => {
  it('needs a session and the Super Admin role', async () => {
    expect(await redirectOf(() => render())).toBe('/login?next=%2Freports%2Freceipts');
    for (const role of ['cashier', 'waitress'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      expect(text(await render())).toContain('Not allowed');
    }
    resetRequest();
    await signInAs(app, 'Cook', 'kitchen');
    expect(await redirectOf(() => render())).toBe('/kds');
  });

  it('shows the photo, the bank table and what is missing, and no "photos delete themselves" notice', async () => {
    const { id: cashier } = await signInAs(app, 'Boss', 'admin');
    const a = await addCompletedOrder(app, { table: 'T12', completedAt: TODAY, pay: [['CBE', 125000]], waiterName: 'Sara', staffName: 'Netsi' });
    const receiptId = await addReceipt(app, a, cashier, 'CBE', 'rc_20261221_070000_aaaaaaaaaaaa.jpg', 125000);
    await addCompletedOrder(app, { table: 'T13', completedAt: TODAY, pay: [['Telebirr', 50000]], staffName: 'Abel' });
    const markup = await render();
    const plain = text(markup);
    expect(plain).toContain('1,250 Br');
    expect(plain).toContain('T12');
    expect(plain).toContain('Sara');
    expect(markup).toContain(`/api/receipt_image.php?id=${receiptId}`);
    expect(markup).toContain('aria-label="Open receipt photo, table T12, CBE, 1,250 Br"');
    expect(plain).toContain('Missing photo');
    expect(plain).toContain('T13');
    expect(plain).not.toMatch(/delete themselves|hours after/i);
    expect(markup).toMatch(/<label[^>]*for="receipt-search"/);
    expect(markup).toContain('role="search"');
  });

  it('filters by bank and search from the URL, with a way to clear', async () => {
    const { id } = await signInAs(app, 'Boss', 'admin');
    const a = await addCompletedOrder(app, { table: 'KEEP', completedAt: TODAY, pay: [['CBE', 1000]] });
    await addReceipt(app, a, id, 'CBE', 'rc_20261221_070000_aaaaaaaaaaaa.jpg');
    const b = await addCompletedOrder(app, { table: 'DROP', completedAt: TODAY, pay: [['Telebirr', 1000]] });
    await addReceipt(app, b, id, 'Telebirr', 'rc_20261221_070100_bbbbbbbbbbbb.jpg');
    const cbe = await render({ bank: 'CBE' });
    expect(cbe).toContain('KEEP');
    expect(cbe).not.toContain('DROP');
    const none = text(await render({ q: 'zzz' }));
    expect(none).toContain('No receipt photos match your filter.');
    expect(none).toContain('Clear the filter');
  });

  it('says so when a range has no photos or gaps', async () => {
    await signInAs(app, 'Boss', 'admin');
    const plain = text(await render({ start: '2026-01-05', end: '2026-01-05' }));
    expect(plain).toContain('No receipt photos in this range.');
    expect(plain).toContain('None. Every bank payment in this range has a receipt photo.');
  });
});
