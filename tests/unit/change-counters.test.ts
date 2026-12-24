/** The topic version numbers kept by the triggers of migration 0001 (PORT_PLAN.md 22.2). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateDb } from '../../src/db/client';
import { LIVE_TOPICS } from '../../src/lib/live/topics';
import { authenticateToken } from '../../src/server/auth/sessions';
import { cookieFrom, createTestApp, loginCall, type TestApp } from '../helpers/app';
import { createTestSchema, query } from '../helpers/database';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
});
afterEach(() => app.cleanup());

const versions = async (): Promise<Record<string, number>> =>
  Object.fromEntries((await query<{ topic: string; version: number }>(app.db, 'SELECT topic, version FROM change_counters')).map((r) => [r.topic, r.version]));

/** The topics whose number moved while `work` ran. */
async function bumped(work: () => Promise<unknown>): Promise<string[]> {
  const before = await versions();
  await work();
  const after = await versions();
  return Object.keys(after).filter((t) => after[t] !== before[t]);
}

const run = (statement: string) => () => query(app.db, statement);

describe('change counters', () => {
  it('has one row per topic', async () => {
    expect(Object.keys(await versions()).sort()).toEqual([...LIVE_TOPICS].sort());
  });

  // In insert order (foreign keys), with the statement that changes a row of each table.
  const tables: [table: string, topic: string, insert: string, update: string][] = [
    ['staff', 'staff', "INSERT INTO staff (id, name, role) VALUES (50, 'N', 'waitress')", "UPDATE staff SET name = 'M' WHERE id = 50"],
    ['menu_categories', 'menu', "INSERT INTO menu_categories (id, name) VALUES (50, 'C')", 'UPDATE menu_categories SET sort_order = 2 WHERE id = 50'],
    ['menu_items', 'menu', "INSERT INTO menu_items (id, name, price_cents, category) VALUES (50, 'I', 1, 'C')", 'UPDATE menu_items SET in_stock = false WHERE id = 50'],
    ['orders', 'orders', "INSERT INTO orders (id, table_no, status, items_total_cents, grand_total_cents) VALUES (50, '1', 'pending', 1, 1)", "UPDATE orders SET table_no = '2' WHERE id = 50"],
    ['order_items', 'orders', "INSERT INTO order_items (id, order_id, item_name, price_cents, quantity, kds_status) VALUES (50, 50, 'I', 1, 1, 'pending')", "UPDATE order_items SET kds_status = 'ready' WHERE id = 50"],
    ['payment_receipts', 'orders', "INSERT INTO payment_receipts (id, order_id, method, image_path, expected_amount_cents, captured_by_id, captured_by_name) VALUES (50, 50, 'Cash', 'a.jpg', 1, 50, 'N')", 'UPDATE payment_receipts SET confirmed = false WHERE id = 50'],
    ['kds_log', 'orders', "INSERT INTO kds_log (id, order_id, order_item_id, menu_item_id, table_no, item_name, quantity, sent_at, ready_at, ready_by) VALUES (50, 1, 1, 1, '1', 'I', 1, 'a', 'b', 'c')", 'UPDATE kds_log SET quantity = 2 WHERE id = 50'],
    ['requests', 'requests', "INSERT INTO requests (id, type, table_no) VALUES (50, 'bill', '1')", "UPDATE requests SET cleared_at = 'x' WHERE id = 50"],
    ['settings', 'settings', "INSERT INTO settings (setting_key, setting_value) VALUES ('k', 'v')", "UPDATE settings SET setting_value = 'w' WHERE setting_key = 'k'"],
  ];

  it('bumps only the topic of the table on insert, update and delete', async () => {
    for (const [table, topic, insert, update] of tables) {
      expect(await bumped(run(insert)), `insert ${table}`).toEqual([topic]);
      expect(await bumped(run(update)), `update ${table}`).toEqual([topic]);
    }
    for (const [table, topic] of [...tables].reverse()) {
      expect(await bumped(run(`DELETE FROM ${table}`)), `delete ${table}`).toEqual([topic]);
    }
  });

  it('moves nothing when a statement changes no row', async () => {
    for (const [table] of tables) {
      expect(await bumped(run(`DELETE FROM ${table} WHERE false`)), `delete ${table}`).toEqual([]);
    }
    expect(await bumped(run("UPDATE requests SET cleared_at = 'x' WHERE id = 999"))).toEqual([]);
  });

  it('has the three triggers on every counted table', async () => {
    const rows = await query<{ name: string }>(
      app.db,
      'SELECT t.tgname AS name FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace = current_schema()::regnamespace',
    );
    const expected = tables.flatMap(([table]) => ['insert', 'update', 'delete'].map((event) => `${table}_bump_${event}`));
    expect(rows.map((r) => r.name).sort()).toEqual(expected.sort());
  });

  it('counts every staff column except the two activity times', async () => {
    const columns = await query<{ name: string }>(app.db, "SELECT column_name AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'staff'");
    const listed = await query<{ name: string }>(
      app.db,
      "SELECT a.attname AS name FROM pg_trigger t JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = ANY (t.tgattr) WHERE t.tgname = 'staff_bump_update' AND t.tgrelid = 'staff'::regclass",
    );
    expect(listed.map((c) => c.name).sort()).toEqual(columns.map((c) => c.name).filter((c) => c !== 'last_active_at' && c !== 'last_login_at').sort());
  });

  it('is not moved by signing in, the session touch, a failed PIN or the lockout', async () => {
    await app.addStaff({ name: 'Elias', pin: '1111' });
    const before = await versions();
    const cookie = cookieFrom((await loginCall('Elias', '1111')).setCookie);
    for (let i = 0; i < 6; i++) await loginCall('Elias', '0000', { ip: '10.0.0.1' });
    app.advance(60);
    const seen = async () => (await query<{ at: string }>(app.db, "SELECT last_active_at AS at FROM staff WHERE name = 'Elias'"))[0]!.at;
    const lastActive = await seen();
    expect(await authenticateToken(app, cookie.split('=')[1])).not.toBeNull();
    expect(await seen()).not.toBe(lastActive); // the touch really wrote
    expect(await versions()).toEqual(before);
  });

  it('is added to a database that already holds data', async () => {
    const old = await createTestSchema();
    try {
      // A database as the earlier release left it: only the first migration applied.
      await query(old.db, 'DROP TABLE change_counters');
      await query(old.db, 'DROP FUNCTION bump_change_counter() CASCADE'); // takes the triggers with it
      await query(old.db, 'DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)');
      await query(old.db, "INSERT INTO requests (type, table_no) VALUES ('bill', '1')");
      await migrateDb(old.db);
      await query(old.db, "INSERT INTO requests (type, table_no) VALUES ('bill', '2')");
      expect((await query(old.db, "SELECT version FROM change_counters WHERE topic = 'requests'"))[0]).toEqual({ version: 1 });
      expect((await query(old.db, 'SELECT count(*) AS n FROM requests'))[0]).toEqual({ n: 2 });
    } finally {
      await old.drop();
    }
  });
});
