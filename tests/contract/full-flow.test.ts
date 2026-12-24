/** The whole service flow through the API, as the legacy cashier, kitchen and waitress pages drive it. */
import { eq } from 'drizzle-orm';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kdsLog, orderItems, orders, paymentReceipts } from '../../src/db/schema';
import { callLegacyForm, callLegacyRaw, createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, get, JPEG, post, type Person } from '../helpers/people';
import { addCategory, addMenuItem, setSetting } from '../helpers/seed';

let app: TestApp;
afterEach(() => app?.cleanup());

describe('cashier -> kitchen -> waitress receipt -> cashier completes', () => {
  let cashier: Person, netsi: Person, kitchen: Person;
  let rice: number, steak: number, cola: number;

  beforeEach(async () => {
    app = await createTestApp();
    cashier = await addAndLogin(app, 'Elias', 'cashier', '1111');
    netsi = await addAndLogin(app, 'Netsi', 'waitress', '2222');
    kitchen = await addAndLogin(app, 'Kitchen', 'kitchen', '3333');
    await addCategory(app, 'Chaofan', 0, true);
    await addCategory(app, 'Drinks', 1, false);
    rice = await addMenuItem(app, { name: 'Fried Rice', category: 'Chaofan', priceCents: 45000, kdsEnabled: true, kdsColor: '#ff8800' });
    steak = await addMenuItem(app, { name: 'Steak', category: 'Chaofan', priceCents: 60000, kdsEnabled: true });
    cola = await addMenuItem(app, { name: 'Cola', category: 'Drinks', priceCents: 5000, kdsEnabled: true });
    await setSetting(app, 'no_receipt_names', 'Beu, Lomi');
  });

  it('completes a split CBE + Cash order with a tip, with correct totals, kitchen log and receipt file', async () => {
    // 1. The cashier places the order for a waitress. The client prices are wrong on purpose.
    const placed = await post('manual_order', cashier, {
      table_no: ' 12 ',
      waiter_id: netsi.id,
      items: [
        { menu_item_id: rice, name: 'Rice', price: 1, quantity: 2 },
        { menu_item_id: steak, name: 'Steak', price: 1, quantity: 1 },
        { menu_item_id: cola, name: 'Cola', price: 1, quantity: 3 },
        { menu_item_id: null, name: 'Foil Paper', price: 1, quantity: 1 },
      ],
    });
    expect(placed.body).toEqual({ ok: true, id: expect.any(Number) });
    const orderId = placed.body.id as number;

    // 2. Everybody sees it: the waitress as hers, the kitchen as a ticket with the two dishes only.
    const mine = (await get('get_orders', netsi)).body.orders as { id: number; table_no: string; needs_receipt: boolean; items: { id: number; item_name: string; price: number; kds_status: string }[] }[];
    expect(mine.map((o) => [o.id, o.table_no, o.needs_receipt])).toEqual([[orderId, '12', true]]);
    expect(mine[0]!.items.map((i) => [i.item_name, i.price, i.kds_status])).toEqual([
      ['Fried Rice', 450, 'pending'],
      ['Steak', 600, 'pending'],
      ['Cola', 50, 'none'],
      ['Foil Paper', 40, 'none'],
    ]);
    const ticket = ((await get('kds_orders', kitchen)).body.orders as { id: number; items: { id: number; item_name: string }[] }[]).find((o) => o.id === orderId)!;
    expect(ticket.items.map((i) => i.item_name)).toEqual(['Fried Rice', 'Steak']);

    // 3. The kitchen cooks the rice, then the steak. Only the second tap finishes the order.
    app.advance(240);
    expect((await post('kds_ready', kitchen, { order_item_id: ticket.items[0]!.id, ready: true })).body).toEqual({ ok: true, order_done: false });
    app.advance(60);
    expect((await post('kds_ready', kitchen, { order_item_id: ticket.items[1]!.id, ready: true })).body).toEqual({ ok: true, order_done: true });
    expect((await get('kds_orders', kitchen)).body.orders).toEqual([]);

    // 4. The waitress photographs the CBE receipt and sends it to the cashier.
    const form = new FormData();
    form.set('order_id', String(orderId));
    form.set('method', 'CBE');
    form.set('image', new Blob([new Uint8Array(JPEG)]), 'receipt.jpg');
    const upload = await callLegacyForm('receipt_upload', form, { cookie: netsi.cookie });
    expect(upload.body).toEqual({ ok: true, receipt: { id: expect.any(Number) } });
    expect((await post('receipt_submit', netsi, { order_id: orderId, methods: ['CBE'] })).body).toEqual({ ok: true });
    const sent = ((await get('get_orders', cashier)).body.orders as { receipt_sent_by: string; receipts: { method: string }[] }[])[0]!;
    expect(sent).toMatchObject({ receipt_sent_by: 'Netsi', receipts: [{ id: (upload.body.receipt as { id: number }).id, method: 'CBE' }] });

    // 5. The cashier completes it, paid CBE + Cash with a 50 Br tip.
    // 2 x 450 + 600 + 3 x 50 + 40 = 1,690 Br; with the tip 1,740 Br.
    const done = await post('complete_order', cashier, {
      order_id: orderId,
      payment_methods: ['CBE', 'Cash'],
      payment_amounts: [1500, 240],
      tip: 50,
      tip_note: '50',
      tip_waiter: 'Netsi',
    });
    expect(done.body).toEqual({ ok: true });

    // The order.
    const order = (await app.db.select().from(orders).where(eq(orders.id, orderId)))[0]!;
    expect(order).toMatchObject({
      status: 'completed',
      tableNo: '12',
      waiterName: 'Netsi',
      itemsTotalCents: 169000,
      tipCents: 5000,
      grandTotalCents: 174000,
      paymentMethods: 'CBE: 1,500 Br + Cash: 240 Br',
      paymentMethod1: 'CBE',
      paymentAmount1Cents: 150000,
      paymentMethod2: 'Cash',
      paymentAmount2Cents: 24000,
      tipWaiter: 'Netsi',
      completedByName: 'Elias',
    });
    expect(order.paymentAmount1Cents! + order.paymentAmount2Cents!).toBe(order.grandTotalCents);

    // The kitchen log.
    const log = await app.db.select().from(kdsLog).where(eq(kdsLog.orderId, orderId)).orderBy(kdsLog.id);
    expect(log.map((l) => [l.itemName, l.quantity, l.prepSeconds, l.readyBy, l.tableNo])).toEqual([
      ['Fried Rice', 2, 240, 'Kitchen', '12'],
      ['Steak', 1, 300, 'Kitchen', '12'],
    ]);
    expect((await app.db.select({ s: orderItems.kdsStatus }).from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(orderItems.id)).map((r) => r.s)).toEqual(['ready', 'ready', 'none', 'none']);

    // The receipt file is in the test storage, linked from its row.
    const receipt = (await app.db.select().from(paymentReceipts).where(eq(paymentReceipts.orderId, orderId)).orderBy(paymentReceipts.id))[0]!;
    expect(receipt).toMatchObject({ method: 'CBE', expectedAmountCents: 169000, capturedByName: 'Netsi', confirmed: true });
    const file = path.join(app.config.storageDir, 'receipts', receipt.imagePath);
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file).equals(JPEG)).toBe(true);
    const photo = await callLegacyRaw('receipt_image', { method: 'GET', query: `id=${receipt.id}`, cookie: netsi.cookie });
    expect(photo.status).toBe(200);

    // The day's lists and the CSV show it.
    expect(((await get('get_completed', cashier)).body.orders as { id: number }[]).map((o) => o.id)).toEqual([orderId]);
    expect((await get('get_orders', cashier)).body.orders).toEqual([]);
    const csv = await callLegacyRaw('export_csv', { method: 'GET', query: 'start=2026-12-21&end=2026-12-21', cookie: cashier.cookie });
    expect(await csv.text()).toContain('2x Fried Rice; 1x Steak; 3x Cola; 1x Foil Paper,"CBE: 1,500 Br + Cash: 240 Br",50,Netsi,Netsi,Elias,1740,CBE,1500,Cash,240');

    // The table is free again.
    expect((await post('manual_order', cashier, { table_no: '12', waiter_id: netsi.id, items: [{ menu_item_id: cola, quantity: 1 }] })).body.ok).toBe(true);
  });

  it('refuses to complete the same order without a receipt until the photo is there', async () => {
    const placed = await post('manual_order', cashier, { table_no: '3', waiter_id: netsi.id, items: [{ menu_item_id: cola, quantity: 1 }] });
    const orderId = placed.body.id as number;
    const pay = { order_id: orderId, payment_methods: ['Telebirr'], payment_amounts: [50], tip: 0, tip_note: '', tip_waiter: '' };
    expect((await post('complete_order', cashier, pay)).body.error).toBe('receipt_required');
    const form = new FormData();
    form.set('order_id', String(orderId));
    form.set('method', 'Telebirr');
    form.set('image', new Blob([new Uint8Array(JPEG)]), 'r.jpg');
    expect((await callLegacyForm('receipt_upload', form, { cookie: cashier.cookie })).body.ok).toBe(true);
    expect((await post('complete_order', cashier, pay)).body.ok).toBe(true);
  });

  it('lets the kitchen recall a finished ticket in one request while the cashier has not closed the order', async () => {
    const placed = await post('manual_order', cashier, { table_no: '4', waiter_id: netsi.id, items: [{ menu_item_id: rice, quantity: 1 }, { menu_item_id: steak, quantity: 1 }] });
    const orderId = placed.body.id as number;
    const ids = (await app.db.select({ id: orderItems.id }).from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(orderItems.id)).map((r) => r.id);
    for (const id of ids) await post('kds_ready', kitchen, { order_item_id: id, ready: true });
    expect(((await get('kds_recent', kitchen)).body.orders as { id: number; can_undo: boolean }[]).map((o) => [o.id, o.can_undo])).toEqual([[orderId, true]]);
    expect((await post('kds_ready', kitchen, { order_id: orderId, ready: false })).body.ok).toBe(true);
    expect(((await get('kds_orders', kitchen)).body.orders as { id: number }[]).map((o) => o.id)).toEqual([orderId]);
    expect(await app.db.select().from(kdsLog).orderBy(kdsLog.id)).toHaveLength(0);
  });
});
