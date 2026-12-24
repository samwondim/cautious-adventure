import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { RECEIPTS_PAGE_SIZE, receiptsReport } from '../../src/server/domain/reports/receipts';
import { parseDayRange } from '../../src/server/domain/reports/range';
import { createTestApp, type TestApp } from '../helpers/app';
import { addCompletedOrder, addReceipt, setSetting } from '../helpers/seed';
import { HAVE_REAL_DATA, openRealData } from '../helpers/real-data';
import { query } from '../helpers/database';

let app: TestApp;
let staffId: number;
const admin = { id: 1, role: 'admin' as const };
beforeEach(async () => {
  app = await createTestApp();
  staffId = await app.addStaff({ name: 'Netsi', role: 'cashier' });
});
afterEach(() => app.cleanup());

const day = parseDayRange('2026-12-10', '2026-12-10');
const NOON = '2026-12-10T09:00:00.000Z';
const photo = (orderId: number, method: string, file: string, cents = 5000) => addReceipt(app, orderId, staffId, method, file, cents);

describe('receipts and totals', () => {
  it('lists the receipt photos of completed orders in the range, with the bank amount from the split', async () => {
    const split = await addCompletedOrder(app, { table: 'A1', completedAt: NOON, pay: [['Cash', 5000], ['CBE', 46000]], waiterName: 'Sara', staffName: 'Netsi' });
    await photo(split, 'CBE', 'rc_20261210_090000_aaaaaaaaaaaa.jpg', 46000);
    const other = await addCompletedOrder(app, { table: 'B2', completedAt: NOON, pay: [['Telebirr', 20000]] });
    await photo(other, 'Telebirr', 'rc_20261210_090100_bbbbbbbbbbbb.jpg', 20000);
    const outside = await addCompletedOrder(app, { completedAt: '2026-12-11T09:00:00.000Z', pay: [['CBE', 1000]] });
    await photo(outside, 'CBE', 'rc_20261211_090000_cccccccccccc.jpg');
    const r = await receiptsReport(app, admin, day);
    expect(r.cards).toMatchObject({ receipts: 2, totalByBankCents: 66000, noPhoto: 0 });
    expect(r.cards.byBank).toEqual([{ method: 'CBE', cents: 46000 }, { method: 'Telebirr', cents: 20000 }]);
    expect(r.list.rows.map((x) => [x.table, x.bank, x.amountCents, x.waitress, x.completedBy, x.takenBy])).toEqual([
      ['B2', 'Telebirr', 20000, null, null, 'x'],
      ['A1', 'CBE', 46000, 'Sara', 'Netsi', 'x'],
    ]);
  });

  it('uses the Addis day of completion for the edges', async () => {
    const early = await addCompletedOrder(app, { completedAt: '2026-12-09T20:59:59.000Z', pay: [['CBE', 1000]] });
    const late = await addCompletedOrder(app, { completedAt: '2026-12-10T20:59:59.000Z', pay: [['CBE', 2000]] });
    const next = await addCompletedOrder(app, { completedAt: '2026-12-10T21:00:00.000Z', pay: [['CBE', 4000]] });
    await photo(early, 'CBE', 'rc_20261209_205959_aaaaaaaaaaaa.jpg');
    await photo(late, 'CBE', 'rc_20261210_205959_bbbbbbbbbbbb.jpg');
    await photo(next, 'CBE', 'rc_20261210_210000_cccccccccccc.jpg');
    expect((await receiptsReport(app, admin, day)).cards).toMatchObject({ receipts: 1, totalByBankCents: 2000 });
  });

  it('is empty for an empty range', async () => {
    const r = await receiptsReport(app, admin, day);
    expect(r.cards).toEqual({ receipts: 0, totalByBankCents: 0, byBank: [], noPhoto: 0 });
    expect(r.list).toMatchObject({ total: 0, rows: [], first: 0, last: 0 });
    expect(r.missing).toEqual([]);
  });
});

describe('filters', () => {
  beforeEach(async () => {
    const a = await addCompletedOrder(app, { table: 'Table 4', completedAt: NOON, pay: [['CBE', 1000]], waiterName: 'Sara', staffName: 'Abel' });
    const b = await addCompletedOrder(app, { table: 'Lomi 1', completedAt: NOON, pay: [['Telebirr', 2000]], waiterName: 'Hana', staffName: 'Netsi' });
    await photo(a, 'CBE', 'rc_20261210_090000_aaaaaaaaaaaa.jpg');
    await photo(b, 'Telebirr', 'rc_20261210_090000_bbbbbbbbbbbb.jpg');
  });

  it('by bank', async () => {
    expect((await receiptsReport(app, admin, day, { bank: 'CBE' })).list.rows.map((r) => r.table)).toEqual(['Table 4']);
    expect((await receiptsReport(app, admin, day, { bank: 'Hiyaw' })).list.total).toBe(0);
  });

  it('by search on table, waitress or cashier, ignoring case', async () => {
    expect((await receiptsReport(app, admin, day, { q: 'lomi' })).list.rows.map((r) => r.table)).toEqual(['Lomi 1']);
    expect((await receiptsReport(app, admin, day, { q: 'SARA' })).list.rows.map((r) => r.table)).toEqual(['Table 4']);
    expect((await receiptsReport(app, admin, day, { q: 'netsi' })).list.rows.map((r) => r.table)).toEqual(['Lomi 1']);
    expect((await receiptsReport(app, admin, day, { q: 'nobody' })).list.total).toBe(0);
  });

  it('treats % and _ in a search as plain characters, and combines bank with search', async () => {
    expect((await receiptsReport(app, admin, day, { q: '%' })).list.total).toBe(0);
    expect((await receiptsReport(app, admin, day, { q: '_' })).list.total).toBe(0);
    expect((await receiptsReport(app, admin, day, { bank: 'CBE', q: 'lomi' })).list.total).toBe(0);
    expect((await receiptsReport(app, admin, day, { bank: 'Telebirr', q: 'lomi' })).list.total).toBe(1);
  });

  it('keeps the cards for the whole range while filtering the list', async () => {
    expect((await receiptsReport(app, admin, day, { bank: 'CBE' })).cards.receipts).toBe(2);
  });

  it('offers the configured banks first, then any other method with a photo', async () => {
    const odd = await addCompletedOrder(app, { completedAt: NOON, pay: [['Old Bank', 100]] });
    await photo(odd, 'Old Bank', 'rc_20261210_090000_dddddddddddd.jpg');
    expect((await receiptsReport(app, admin, day)).banks).toEqual(['Telebirr', 'CBE', 'Hiyaw', 'Old Bank']);
  });

  it('pages the list', async () => {
    for (let i = 0; i < RECEIPTS_PAGE_SIZE; i++) {
      const o = await addCompletedOrder(app, { table: `P${i}`, completedAt: NOON, pay: [['CBE', 100]] });
      await photo(o, 'CBE', `rc_20261210_09${String(i).padStart(2, '0')}00_${String(i).padStart(12, 'e')}.jpg`);
    }
    const first = await receiptsReport(app, admin, day);
    expect(first.list).toMatchObject({ page: 1, pageCount: 2, total: RECEIPTS_PAGE_SIZE + 2 });
    expect(first.list.rows).toHaveLength(RECEIPTS_PAGE_SIZE);
    expect((await receiptsReport(app, admin, day, { page: 2 })).list.rows).toHaveLength(2);
  });
});

describe('bank payments without a photo', () => {
  it('lists a bank payment with no photo for its method, but not cash and not a method that has one', async () => {
    const photographed = await addCompletedOrder(app, { table: 'OK', completedAt: NOON, pay: [['CBE', 1000]] });
    await photo(photographed, 'CBE', 'rc_20261210_090000_aaaaaaaaaaaa.jpg');
    await addCompletedOrder(app, { table: 'CASH', completedAt: NOON, pay: [['Cash', 1000]] });
    await addCompletedOrder(app, { table: 'NOPHOTO', completedAt: NOON, pay: [['Telebirr', 3000]], staffName: 'Abel' });
    const r = await receiptsReport(app, admin, day);
    expect(r.missing.map((m) => [m.table, m.method, m.amountCents, m.completedBy])).toEqual([['NOPHOTO', 'Telebirr', 3000, 'Abel']]);
    expect(r.cards.noPhoto).toBe(1);
  });

  it('checks each method of a split payment on its own', async () => {
    const o = await addCompletedOrder(app, { table: 'SPLIT', completedAt: NOON, pay: [['CBE', 1000], ['Telebirr', 2000]] });
    await photo(o, 'CBE', 'rc_20261210_090000_aaaaaaaaaaaa.jpg');
    expect((await receiptsReport(app, admin, day)).missing.map((m) => [m.method, m.amountCents])).toEqual([['Telebirr', 2000]]);
  });

  it('skips delivery tables on the no-receipt list, by the cashier screen rule', async () => {
    await setSetting(app, 'no_receipt_names', 'Beu, Lomi');
    await addCompletedOrder(app, { table: 'Lomi 8540', completedAt: NOON, pay: [['CBE', 1000]] });
    await addCompletedOrder(app, { table: 'Lomii 8613', completedAt: NOON, pay: [['CBE', 1000]] });
    expect((await receiptsReport(app, admin, day)).missing.map((m) => m.table)).toEqual(['Lomii 8613']);
  });

  it('counts nothing when no configured method needs a receipt', async () => {
    await setSetting(app, 'payment_methods', JSON.stringify([{ name: 'Cash', needs_receipt: false }, { name: 'CBE', needs_receipt: false }]));
    await addCompletedOrder(app, { completedAt: NOON, pay: [['CBE', 1000]] });
    expect((await receiptsReport(app, admin, day)).missing).toEqual([]);
  });

  it('ignores payments from before the first photo was ever taken', async () => {
    await addCompletedOrder(app, { table: 'OLD', completedAt: '2026-12-01T09:00:00.000Z', pay: [['CBE', 1000]] });
    const first = await addCompletedOrder(app, { table: 'FIRST', completedAt: '2026-12-05T09:00:00.000Z', pay: [['CBE', 1000]] });
    await photo(first, 'CBE', 'rc_20261205_090000_aaaaaaaaaaaa.jpg');
    await addCompletedOrder(app, { table: 'AFTER', completedAt: '2026-12-06T09:00:00.000Z', pay: [['CBE', 1000]] });
    const r = await receiptsReport(app, admin, parseDayRange('2026-12-01', '2026-12-10'));
    expect(r.missing.map((m) => m.table)).toEqual(['AFTER']);
    expect(r.photosSince).toBe('2026-12-05T09:00:00.000Z');
  });
});

describe('access', () => {
  it('is for the admin only', async () => {
    for (const role of ['cashier', 'waitress', 'kitchen'] as const) await expect(receiptsReport(app, { id: 2, role }, day)).rejects.toThrow(expect.objectContaining({ code: 'not_allowed' }));
  });
});

describe.skipIf(!HAVE_REAL_DATA)('real-data copy', () => {
  it('shows every receipt photo of completed orders, and the photo amounts match the payment split', async () => {
    const real = await openRealData();
    try {
      const all = await receiptsReport(real, admin, parseDayRange('2026-01-01', '2026-12-31'));
      const raw = (await query(real.db, `SELECT count(*) AS n FROM payment_receipts r JOIN orders o ON o.id = r.order_id WHERE o.status = 'completed'`))[0] as { n: number };
      expect(all.cards.receipts).toBe(raw.n);
      expect(all.list.total).toBe(raw.n);
      expect(all.cards.totalByBankCents).toBeGreaterThan(0);
      expect(all.photosSince).not.toBeNull();
      const photoAmounts = ((await query(real.db, `SELECT sum(expected_amount_cents) AS s FROM payment_receipts`))[0] as { s: number }).s;
      const rowSum = async (page: number) => (await receiptsReport(real, admin, parseDayRange('2026-01-01', '2026-12-31'), { page })).list.rows.reduce((a, r) => a + r.amountCents, 0);
      let sum = 0;
      for (let p = 1; p <= all.list.pageCount; p++) sum += await rowSum(p);
      expect(sum).toBe(photoAmounts);
    } finally {
      await real.close();
    }
  });
});
