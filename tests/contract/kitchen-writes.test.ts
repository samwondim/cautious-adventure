import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { kdsLog, orderItems } from '../../src/db/schema';
import { createTestApp, T0, type TestApp } from '../helpers/app';
import { addAndLogin, get, post, type Person } from '../helpers/people';
import { orders } from '../../src/db/schema';
import { addCategory, addMenuItem, addOrder } from '../helpers/seed';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, kitchen: Person;
let riceId: number, steakId: number, otherId: number;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier');
  netsi = await addAndLogin(app, 'netsi', 'waitress');
  kitchen = await addAndLogin(app, 'Kitchen', 'kitchen');
  await addCategory(app, 'Chaofan', 0);
  riceId = await addMenuItem(app, { name: 'Fried Rice', category: 'Chaofan' });
  steakId = await addMenuItem(app, { name: 'Steak', category: 'Chaofan' });
  otherId = await addMenuItem(app, { name: 'Noodles', category: 'Chaofan' });
});
afterEach(() => app.cleanup());

const secondsAgo = (s: number) => new Date(app.now().getTime() - s * 1000).toISOString();
const items = async (orderId: number) => await app.db.select().from(orderItems).where(eq(orderItems.orderId, orderId)).orderBy(orderItems.id);
const logs = async () => await app.db.select().from(kdsLog).orderBy(kdsLog.id);
const ready = (who: Person | null, order_item_id: number, flag = true) => post('kds_ready', who, { order_item_id, ready: flag });

/** Two kitchen items and a drink. */
const seed = () =>
  addOrder(app, {
    table: '9',
    createdAt: secondsAgo(600),
    items: [
      { name: 'Fried Rice', kds: 'pending', sentAt: secondsAgo(600), menuItemId: riceId, quantity: 2 },
      { name: 'Steak', kds: 'pending', sentAt: secondsAgo(540), menuItemId: steakId },
      { name: 'Cola', kds: 'none' },
    ],
  });

describe('kds_ready, single item', () => {
  it('marks an item ready, stamps who and when, and writes the kitchen log', async () => {
    const id = await seed();
    const [rice] = await items(id);
    app.advance(120);
    expect((await ready(kitchen, rice!.id)).body).toEqual({ ok: true, order_done: false });
    expect((await items(id))[0]).toMatchObject({ kdsStatus: 'ready', kdsReadyAt: new Date(T0.getTime() + 120_000).toISOString(), kdsReadyBy: 'Kitchen' });
    expect(await logs()).toEqual([
      {
        id: expect.any(Number),
        orderId: id,
        orderItemId: rice!.id,
        menuItemId: riceId,
        tableNo: '9',
        itemName: 'Fried Rice',
        quantity: 2,
        sentAt: new Date(T0.getTime() - 600_000).toISOString(),
        readyAt: new Date(T0.getTime() + 120_000).toISOString(),
        prepSeconds: 720,
        readyBy: 'Kitchen',
      },
    ]);
  });

  it('reports order_done only when every kitchen item is ready, ignoring drinks', async () => {
    const id = await seed();
    const [rice, steak] = await items(id);
    expect((await ready(kitchen, rice!.id)).body.order_done).toBe(false);
    expect((await ready(kitchen, steak!.id)).body).toEqual({ ok: true, order_done: true });
    expect(await logs()).toHaveLength(2);
  });

  it('is idempotent: a second tap on a ready item adds no log line', async () => {
    const id = await seed();
    const [rice] = await items(id);
    await ready(kitchen, rice!.id);
    await ready(kitchen, rice!.id);
    expect(await logs()).toHaveLength(1);
  });

  it('undo puts the item back to pending, clears the stamps and deletes its latest log line', async () => {
    const id = await seed();
    const [rice, steak] = await items(id);
    await ready(kitchen, rice!.id);
    await ready(kitchen, steak!.id);
    expect((await ready(kitchen, rice!.id, false)).body).toEqual({ ok: true, order_done: false });
    expect((await items(id))[0]).toMatchObject({ kdsStatus: 'pending', kdsReadyAt: null, kdsReadyBy: null });
    expect((await logs()).map((l) => l.orderItemId)).toEqual([steak!.id]);
  });

  it('undo removes only the latest line when an item was marked ready twice before', async () => {
    const id = await seed();
    const [rice] = await items(id);
    await ready(kitchen, rice!.id);
    await ready(kitchen, rice!.id, false);
    app.advance(30);
    await ready(kitchen, rice!.id);
    await ready(kitchen, rice!.id, false);
    expect(await logs()).toHaveLength(0);
  });

  it('undo of an item that is not ready changes nothing', async () => {
    const id = await seed();
    expect((await ready(kitchen, (await items(id))[0]!.id, false)).body).toEqual({ ok: true, order_done: false });
    expect(await logs()).toHaveLength(0);
  });

  it('is open to admin, cashier and the kitchen, and refused to a waitress', async () => {
    const id = await seed();
    const [rice, steak] = await items(id);
    expect((await ready(admin, rice!.id)).body.ok).toBe(true);
    expect((await ready(cashier, steak!.id)).body.ok).toBe(true);
    expect((await ready(netsi, rice!.id, false)).body.error).toBe('not_allowed');
    expect((await ready(null, rice!.id)).body.error).toBe('not_authenticated');
  });

  it('answers order_not_editable for a closed order or an unknown item', async () => {
    for (const status of ['completed', 'cancelled'] as const) {
      const id = await addOrder(app, { table: status, status, items: [{ kds: 'pending', menuItemId: riceId }] });
      expect(await ready(kitchen, (await items(id))[0]!.id)).toMatchObject({ status: 400, body: { ok: false, error: 'order_not_editable' } });
    }
    expect((await ready(kitchen, 9999)).body.error).toBe('order_not_editable');
    expect(await logs()).toHaveLength(0);
  });

  it('answers not_a_kitchen_item for a drink or other non-kitchen line', async () => {
    const id = await seed();
    expect((await ready(kitchen, (await items(id))[2]!.id)).body.error).toBe('not_a_kitchen_item');
  });

  it('answers invalid_request for a malformed body', async () => {
    expect((await post('kds_ready', kitchen, { ready: true })).body.error).toBe('invalid_request');
    expect((await post('kds_ready', kitchen, { order_item_id: 1 })).body.error).toBe('invalid_request');
    expect((await post('kds_ready', kitchen, { order_id: 1, ready: true })).body.error).toBe('invalid_request');
  });

  it('feeds kds_orders and kds_recent as the kitchen screen expects', async () => {
    const id = await seed();
    const [rice, steak] = await items(id);
    await ready(kitchen, rice!.id);
    expect(((await get('kds_orders', kitchen)).body.orders as { items: { kds_status: string }[] }[])[0]!.items.map((i) => i.kds_status)).toEqual(['ready', 'pending']);
    await ready(kitchen, steak!.id);
    expect((await get('kds_orders', kitchen)).body.orders).toEqual([]);
    expect(((await get('kds_recent', kitchen)).body.orders as { id: number; can_undo: boolean }[]).map((o) => [o.id, o.can_undo])).toEqual([[id, true]]);
  });
});

describe('kds_ready, batch recall (A16)', () => {
  const recall = (who: Person | null, order_id: number) => post('kds_ready', who, { order_id, ready: false });

  it('puts every ready kitchen item of the order back, and deletes their log lines, in one go', async () => {
    const id = await seed();
    const other = await addOrder(app, { table: '2', items: [{ kds: 'pending', menuItemId: otherId }] });
    const [rice, steak] = await items(id);
    await ready(kitchen, rice!.id);
    await ready(kitchen, steak!.id);
    await ready(kitchen, (await items(other))[0]!.id);
    expect((await recall(kitchen, id)).body).toEqual({ ok: true, order_done: false });
    expect((await items(id)).map((i) => i.kdsStatus)).toEqual(['pending', 'pending', 'none']);
    expect((await items(id)).every((i) => i.kdsReadyAt === null && i.kdsReadyBy === null)).toBe(true);
    expect((await logs()).map((l) => l.orderId)).toEqual([other]); // the other order's line is untouched
  });

  it('is all or nothing: a closed order is refused and nothing changes', async () => {
    const id = await seed();
    const [rice, steak] = await items(id);
    await ready(kitchen, rice!.id);
    await ready(kitchen, steak!.id);
    await app.db.update(orders).set({ status: 'completed' }).where(eq(orders.id, id));
    expect(await recall(kitchen, id)).toMatchObject({ status: 400, body: { error: 'order_not_editable' } });
    expect((await items(id)).map((i) => i.kdsStatus)).toEqual(['ready', 'ready', 'none']);
    expect(await logs()).toHaveLength(2);
    expect((await recall(kitchen, 9999)).body.error).toBe('order_not_editable');
  });

  it('is open to admin, cashier and kitchen, and refused to a waitress', async () => {
    const id = await seed();
    for (const who of [admin, cashier, kitchen]) expect((await recall(who, id)).body.ok).toBe(true);
    expect((await recall(netsi, id)).body.error).toBe('not_allowed');
  });
});

describe('kds_quick_remove', () => {
  const insertLog = async () =>
    (await app.db
      .insert(kdsLog)
      .values({ orderId: 1, orderItemId: 1, menuItemId: 1, tableNo: '1', itemName: 'Rice', quantity: 1, sentAt: secondsAgo(60), readyAt: secondsAgo(0), prepSeconds: 60, readyBy: 'Kitchen' })
      .returning({ id: kdsLog.id }))[0]!.id;

  it('deletes one log line, for the admin only', async () => {
    const a = await insertLog();
    const b = await insertLog();
    expect((await post('kds_quick_remove', admin, { log_id: a })).body).toEqual({ ok: true });
    expect((await logs()).map((l) => l.id)).toEqual([b]);
  });

  it('answers not_found for a line that is not there', async () => {
    expect(await post('kds_quick_remove', admin, { log_id: 9999 })).toMatchObject({ status: 404, body: { ok: false, error: 'not_found' } });
  });

  it('refuses every other role', async () => {
    const a = await insertLog();
    for (const who of [cashier, netsi, kitchen]) expect((await post('kds_quick_remove', who, { log_id: a })).body.error).toBe('not_allowed');
    expect((await post('kds_quick_remove', null, { log_id: a })).body.error).toBe('not_authenticated');
    expect((await post('kds_quick_remove', admin, { log_id: 'x' })).body.error).toBe('invalid_request');
    expect(await logs()).toHaveLength(1);
  });
});
