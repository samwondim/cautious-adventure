/**
 * The rules that read and then write must hold when requests arrive together. SQLite gave that for free by running one
 * statement at a time; on PostgreSQL it is `writeTransaction` (src/db/client.ts).
 */
import bcrypt from 'bcryptjs';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { closeDb, openDb, schemaOf, writeTransaction } from '../../src/db/client';
import { createTestApp, type TestApp } from '../helpers/app';
import { query, TEST_DATABASE_URL } from '../helpers/database';
import { addAndLogin, post, type Person } from '../helpers/people';
import { addCategory, addMenuItem, addOrder, addRequest, setSetting } from '../helpers/seed';
import { v1 } from '../helpers/v1';

let app: TestApp;
let admin: Person, cashier: Person;
let dish: number;
beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier', '2345');
  await addCategory(app, 'Chaofan', 0);
  dish = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
});
afterEach(() => app.cleanup());

const count = async (statement: string) => (await query<{ n: number }>(app.db, statement))[0]!.n;
const outcomes = (results: { body: Record<string, unknown> }[]) => results.map((r) => (r.body.ok ? 'ok' : String(r.body.error))).sort();

describe('requests that arrive together', () => {
  it('open one order for a table, not two', async () => {
    const place = () => post('manual_order', cashier, { table_no: '4', items: [{ menu_item_id: dish, quantity: 1 }], waiter_id: 0 });
    expect(outcomes(await Promise.all([place(), place(), place()]))).toEqual(['ok', 'table_in_use', 'table_in_use']);
    expect(await count('SELECT count(*) AS n FROM orders')).toBe(1);
  });

  it('complete an order once', async () => {
    const id = await addOrder(app);
    const complete = () => post('complete_order', cashier, { order_id: id, payment_methods: ['Cash'], payment_amounts: [50], tip: 0 });
    expect(outcomes(await Promise.all([complete(), complete()]))).toEqual(['ok', 'order_not_found_or_completed']);
    const log = readFileSync(path.join(app.config.storageDir, 'backups', 'autolog-2026-12.jsonl'), 'utf8');
    expect(log.split('\n').filter(Boolean)).toHaveLength(1);
  });

  it('keep one active admin', async () => {
    const other = await addAndLogin(app, 'admin2', 'admin', '5678');
    const remove = (who: Person, id: number) => post('staff_manage', who, { action: 'set_active', id, active: 0 });
    const results = await Promise.all([remove(admin, other.id), remove(other, admin.id)]);
    expect(results.filter((r) => r.body.ok)).toHaveLength(1);
    expect(await count("SELECT count(*) AS n FROM staff WHERE role = 'admin' AND active")).toBe(1);
  });

  it('never delete an order the reset snapshot does not hold', async () => {
    await setSetting(app, 'master_reset_pin_hash', bcrypt.hashSync('7391', 4));
    await addOrder(app, { table: '1' });
    const [reset, placed] = await Promise.all([
      post('reset', admin, { pin: '7391' }),
      post('manual_order', cashier, { table_no: '9', items: [{ menu_item_id: dish, quantity: 1 }], waiter_id: 0 }),
    ]);
    expect([reset.body.ok, placed.body.ok]).toEqual([true, true]);
    const snapshot = JSON.parse(readFileSync(path.join(app.config.storageDir, 'backups', String(reset.body.snapshot)), 'utf8')) as { tables: { orders: unknown[] } };
    expect(snapshot.tables.orders.length + (await count('SELECT count(*) AS n FROM orders'))).toBe(2);
  });

  it('are answered only once the row is written', async () => {
    const id = await addRequest(app, 'bill', '7');
    let answered = false;
    let pending: Promise<unknown> | undefined;
    await app.db.transaction(async (tx) => {
      await tx.execute(sql`select id from requests where id = ${id} for update`);
      pending = v1('POST', `requests/${id}/clear`, cashier).then(() => (answered = true));
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(answered).toBe(false);
    });
    await pending;
    expect(await count('SELECT count(*) AS n FROM requests WHERE cleared_at IS NOT NULL')).toBe(1);
  });

  it('wait for a writer of another process', async () => {
    const elsewhere = await openDb(TEST_DATABASE_URL, { schema: schemaOf(app.db)!, max: 2 }); // its own pool and queue
    try {
      const order: string[] = [];
      const writer = (db: TestApp['db'], name: string) =>
        writeTransaction(db, async (tx) => {
          order.push(`${name} in`);
          await tx.execute(sql`select pg_sleep(0.1)`);
          order.push(`${name} out`);
        });
      await Promise.all([writer(app.db, 'a'), writer(elsewhere, 'b')]);
      expect([order[0]!.slice(0, 1), order[2]!.slice(0, 1)]).toEqual([order[1]!.slice(0, 1), order[3]!.slice(0, 1)]);
    } finally {
      await closeDb(elsewhere);
    }
  });
});
