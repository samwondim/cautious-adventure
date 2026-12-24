import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orders } from '../../src/db/schema';
import { callLegacy, callLegacyRaw, createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, get, type Person } from '../helpers/people';
import { addOrder } from '../helpers/seed';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, kitchen: Person;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier');
  netsi = await addAndLogin(app, 'netsi', 'waitress');
  kitchen = await addAndLogin(app, 'kitchen', 'kitchen');
});
afterEach(() => app.cleanup());

const BOM = '\uFEFF';

async function completed(completedAt: string, fields: Partial<typeof orders.$inferInsert> = {}, items: { name?: string; priceCents?: number; quantity?: number }[] = [{}]): Promise<number> {
  const id = await addOrder(app, { status: 'completed', completedAt, createdAt: completedAt, items });
  await app.db
    .update(orders)
    .set({ paymentMethods: 'Cash', paymentMethod1: 'Cash', paymentAmount1Cents: 5000, completedByName: 'cashier', ...fields })
    .where(eq(orders.id, id));
  return id;
}

async function csv(query: string, who: Person | null = admin) {
  const res = await callLegacyRaw('export_csv', { method: 'GET', query, cookie: who?.cookie ?? null });
  // `res.text()` drops a leading byte order mark; decode by hand to see it.
  const bytes = Buffer.from(await res.arrayBuffer());
  return { res, bytes, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) };
}
const lines = (text: string) => text.slice(BOM.length).split('\r\n').filter(Boolean);

describe('export_csv', () => {
  it('sends a UTF-8 file with a byte order mark, named after the range', async () => {
    const { res, text, bytes } = await csv('start=2026-12-21&end=2026-12-21');
    expect(res.status).toBe(200);
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="origin-orders-2026-12-21-to-2026-12-21.csv"');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(text.startsWith(BOM)).toBe(true);
    expect(lines(text)).toEqual(['Time,Table,Items,Payment,Tip,Tip To,Waiter,Staff,Total,Method 1,Amount 1,Method 2,Amount 2']);
  });

  it('writes one row per completed order with the daily report columns, then each payment', async () => {
    await completed('2026-12-21T08:09:00.000Z', { tableNo: '12', waiterName: 'Netsi', tipCents: 2000, tipWaiter: 'Addisu', grandTotalCents: 47000, paymentMethods: 'CBE: 300 Br + Cash: 170 Br', paymentMethod1: 'CBE', paymentAmount1Cents: 30000, paymentMethod2: 'Cash', paymentAmount2Cents: 17000 }, [
      { name: 'Fried Rice', quantity: 2, priceCents: 20000 },
      { name: 'Cola', quantity: 1, priceCents: 5000 },
    ]);
    await completed('2026-12-21T09:00:00.000Z', { tableNo: 'Lomi 8824', waiterName: null, grandTotalCents: 5000 });
    const { text } = await csv('start=2026-12-21&end=2026-12-21');
    expect(lines(text).slice(1)).toEqual([
      '2026-12-21 11:09,12,2x Fried Rice; 1x Cola,CBE: 300 Br + Cash: 170 Br,20,Addisu,Netsi,cashier,470,CBE,300,Cash,170',
      '2026-12-21 12:00,Lomi 8824,1x Burger,Cash,0,,,cashier,50,Cash,50,,',
    ]);
  });

  it('includes the orders of the Addis days asked for, and no others', async () => {
    await completed('2026-12-20T20:59:59.000Z', { tableNo: 'before' }); // 23:59:59 on the 20th in Addis
    await completed('2026-12-20T21:00:00.000Z', { tableNo: 'first' }); // 00:00:00 on the 21st
    await completed('2026-12-22T20:59:59.000Z', { tableNo: 'last' }); // 23:59:59 on the 22nd
    await completed('2026-12-22T21:00:00.000Z', { tableNo: 'after' }); // 00:00:00 on the 23rd
    const { text } = await csv('start=2026-12-21&end=2026-12-22');
    expect(lines(text).slice(1).map((l) => l.split(',')[1])).toEqual(['first', 'last']);
  });

  it('leaves out pending and cancelled orders', async () => {
    await completed('2026-12-21T08:00:00.000Z', { tableNo: 'done' });
    await addOrder(app, { table: 'open', status: 'pending' });
    await addOrder(app, { table: 'gone', status: 'cancelled', completedAt: '2026-12-21T08:00:00.000Z' });
    expect(lines((await csv('start=2026-12-21&end=2026-12-21')).text).slice(1)).toHaveLength(1);
  });

  it('neutralises spreadsheet formulas in every text cell', async () => {
    await completed(
      '2026-12-21T08:00:00.000Z',
      { tableNo: '=HYPERLINK("http://evil","x")', waiterName: '@SUM(A1)', tipWaiter: '+1', completedByName: '-2+3', paymentMethods: '\tcmd' },
      [{ name: '=1+1' }],
    );
    const { text } = await csv('start=2026-12-21&end=2026-12-21');
    const row = lines(text)[1]!;
    expect(row).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(row).toContain("'@SUM(A1)");
    expect(row).toContain("'+1");
    expect(row).toContain("'-2+3");
    expect(row).toContain("'\tcmd");
    expect(row).toContain("1x =1+1"); // not at the start of the cell
    for (const cell of ['=', '+', '-', '@']) expect(row.split(',').filter((c) => c.startsWith(cell))).toEqual([]);
  });

  it('quotes cells with commas, quotes and line breaks', async () => {
    await completed('2026-12-21T08:00:00.000Z', { tableNo: 'A, "B"\nC' });
    const { text } = await csv('start=2026-12-21&end=2026-12-21');
    expect(text).toContain('"A, ""B""\nC"');
  });

  it('keeps non-ASCII names intact', async () => {
    await completed('2026-12-21T08:00:00.000Z', { waiterName: 'ነጻነት' }, [{ name: 'ጥብስ' }]);
    const { text } = await csv('start=2026-12-21&end=2026-12-21');
    expect(text).toContain('1x ጥብስ');
    expect(text).toContain('ነጻነት');
  });

  it('answers bad_dates for a missing, malformed or reversed range', async () => {
    for (const q of ['', 'start=2026-12-21', 'start=21-12-2026&end=2026-12-21', 'start=2026-02-30&end=2026-03-01', 'start=2026-12-22&end=2026-12-21', 'start=x&end=y']) {
      const res = await callLegacy('export_csv', { method: 'GET', cookie: admin.cookie, query: q });
      expect(res).toMatchObject({ status: 400, body: { ok: false, error: 'bad_dates' } });
    }
  });

  it('allows 366 days and answers range_too_long for 367', async () => {
    expect((await csv('start=2025-12-21&end=2026-12-21')).res.status).toBe(200); // 366 days
    const long = await callLegacy('export_csv', { method: 'GET', cookie: admin.cookie, query: 'start=2025-12-20&end=2026-12-21' });
    expect(long).toMatchObject({ status: 400, body: { ok: false, error: 'range_too_long' } });
  });

  it('is open to admin and cashier, and refused to everyone else', async () => {
    for (const who of [admin, cashier]) expect((await csv('start=2026-12-21&end=2026-12-21', who)).res.status).toBe(200);
    for (const who of [netsi, kitchen]) expect((await get('export_csv', who, 'start=2026-12-21&end=2026-12-21')).body.error).toBe('not_allowed');
    expect((await get('export_csv', null, 'start=2026-12-21&end=2026-12-21')).body.error).toBe('not_authenticated');
  });
});
