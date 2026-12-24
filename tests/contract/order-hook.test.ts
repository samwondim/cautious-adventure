import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const hook = vi.hoisted(() => ({ calls: [] as unknown[], fail: false }));
vi.mock('../../src/server/domain/order-hooks', () => ({
  onOrderClosed: (_app: unknown, event: unknown) => {
    hook.calls.push(event);
    if (hook.fail) throw new Error('hook broke');
  },
}));

import { createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, post, type Person } from '../helpers/people';
import { addOrder } from '../helpers/seed';

let app: TestApp;
let admin: Person, cashier: Person;
beforeEach(async () => {
  hook.calls = [];
  hook.fail = false;
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier');
});
afterEach(() => app.cleanup());

const complete = (who: Person, order_id: number) => post('complete_order', who, { order_id, payment_methods: ['Cash'], payment_amounts: [50], tip: 0 });

describe('onOrderClosed (the phase 5 hook)', () => {
  it('runs once after complete_order commits', async () => {
    const id = await addOrder(app);
    expect((await complete(cashier, id)).body.ok).toBe(true);
    expect(hook.calls).toEqual([{ orderId: id, outcome: 'completed', staffId: cashier.id, staffName: 'cashier' }]);
  });

  it('runs once after delete_order commits', async () => {
    const id = await addOrder(app);
    expect((await post('delete_order', admin, { order_id: id })).body.ok).toBe(true);
    expect(hook.calls).toEqual([{ orderId: id, outcome: 'cancelled', staffId: admin.id, staffName: 'admin' }]);
  });

  it('does not run when the request is refused', async () => {
    const done = await addOrder(app, { status: 'completed' });
    await complete(cashier, done);
    await post('delete_order', admin, { order_id: done });
    await post('complete_order', cashier, { order_id: await addOrder(app, { table: '2' }), payment_methods: ['Cash'], payment_amounts: [50], tip: -1 });
    expect(hook.calls).toEqual([]);
  });

  it('never changes the outcome: a failing hook still leaves the order completed', async () => {
    hook.fail = true;
    const id = await addOrder(app);
    expect((await complete(cashier, id)).body).toEqual({ ok: true });
    expect(hook.calls).toHaveLength(1);
  });
});
