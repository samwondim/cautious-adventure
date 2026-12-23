/** The topic version numbers kept by the triggers of migration 0001 (PORT_PLAN.md 22.2). */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateDb, openDb } from '../../src/db/client';
import { LIVE_TOPICS } from '../../src/lib/live/topics';
import { authenticateToken } from '../../src/server/auth/sessions';
import { cookieFrom, createTestApp, loginCall, type TestApp } from '../helpers/app';

let app: TestApp;
beforeEach(() => {
  app = createTestApp();
});
afterEach(() => app.cleanup());

const versions = (): Record<string, number> =>
  Object.fromEntries((app.db.$client.prepare('SELECT topic, version FROM change_counters').all() as { topic: string; version: number }[]).map((r) => [r.topic, r.version]));

/** The topics whose number moved while `work` ran. */
function bumped(work: () => void): string[] {
  const before = versions();
  work();
  const after = versions();
  return Object.keys(after).filter((t) => after[t] !== before[t]);
}

const run = (statement: string) => () => void app.db.$client.prepare(statement).run();

describe('change counters', () => {
  it('has one row per topic', () => {
    expect(Object.keys(versions()).sort()).toEqual([...LIVE_TOPICS].sort());
  });

  // In insert order (foreign keys), with the statement that changes a row of each table.
  const tables: [table: string, topic: string, insert: string, update: string][] = [
    ['staff', 'staff', "INSERT INTO staff (id, name, role) VALUES (50, 'N', 'waitress')", "UPDATE staff SET name = 'M' WHERE id = 50"],
    ['menu_categories', 'menu', "INSERT INTO menu_categories (id, name) VALUES (50, 'C')", 'UPDATE menu_categories SET sort_order = 2 WHERE id = 50'],
    ['menu_items', 'menu', "INSERT INTO menu_items (id, name, price_cents, category) VALUES (50, 'I', 1, 'C')", 'UPDATE menu_items SET in_stock = 0 WHERE id = 50'],
    ['orders', 'orders', "INSERT INTO orders (id, table_no, status, items_total_cents, grand_total_cents) VALUES (50, '1', 'pending', 1, 1)", "UPDATE orders SET table_no = '2' WHERE id = 50"],
    ['order_items', 'orders', "INSERT INTO order_items (id, order_id, item_name, price_cents, quantity, kds_status) VALUES (50, 50, 'I', 1, 1, 'pending')", "UPDATE order_items SET kds_status = 'ready' WHERE id = 50"],
    ['payment_receipts', 'orders', "INSERT INTO payment_receipts (id, order_id, method, image_path, expected_amount_cents, captured_by_id, captured_by_name) VALUES (50, 50, 'Cash', 'a.jpg', 1, 50, 'N')", 'UPDATE payment_receipts SET confirmed = 0 WHERE id = 50'],
    ['kds_log', 'orders', "INSERT INTO kds_log (id, order_id, order_item_id, menu_item_id, table_no, item_name, quantity, sent_at, ready_at, ready_by) VALUES (50, 1, 1, 1, '1', 'I', 1, 'a', 'b', 'c')", 'UPDATE kds_log SET quantity = 2 WHERE id = 50'],
    ['requests', 'requests', "INSERT INTO requests (id, type, table_no) VALUES (50, 'bill', '1')", "UPDATE requests SET cleared_at = 'x' WHERE id = 50"],
    ['settings', 'settings', "INSERT INTO settings (setting_key, setting_value) VALUES ('k', 'v')", "UPDATE settings SET setting_value = 'w' WHERE setting_key = 'k'"],
  ];

  it('bumps only the topic of the table on insert, update and delete', () => {
    for (const [table, topic, insert, update] of tables) {
      expect(bumped(run(insert)), `insert ${table}`).toEqual([topic]);
      expect(bumped(run(update)), `update ${table}`).toEqual([topic]);
    }
    for (const [table, topic] of [...tables].reverse()) {
      expect(bumped(run(`DELETE FROM ${table}`)), `delete ${table}`).toEqual([topic]);
    }
  });

  it('counts every staff column except the two activity times', () => {
    const columns = (app.db.$client.pragma('table_info(staff)') as { name: string }[]).map((c) => c.name);
    const trigger = app.db.$client.prepare("SELECT sql FROM sqlite_master WHERE name = 'staff_bump_update'").get() as { sql: string };
    const listed = [...trigger.sql.split(' ON ')[0]!.matchAll(/`(\w+)`/g)].map((m) => m[1]).filter((n) => n !== 'staff_bump_update');
    expect(listed.sort()).toEqual(columns.filter((c) => c !== 'last_active_at' && c !== 'last_login_at').sort());
  });

  it('is not moved by signing in, the session touch, a failed PIN or the lockout', async () => {
    app.addStaff({ name: 'Elias', pin: '1111' });
    const before = versions();
    const cookie = cookieFrom((await loginCall('Elias', '1111')).setCookie);
    for (let i = 0; i < 6; i++) await loginCall('Elias', '0000', { ip: '10.0.0.1' });
    app.advance(60);
    const seen = () => app.db.get<{ at: string }>(sql`SELECT last_active_at AS at FROM staff WHERE name = 'Elias'`)!.at;
    const lastActive = seen();
    expect(authenticateToken(app, cookie.split('=')[1])).not.toBeNull();
    expect(seen()).not.toBe(lastActive); // the touch really wrote
    expect(versions()).toEqual(before);
  });

  it('is added to a database that already holds data', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'origin-counters-'));
    try {
      const db = openDb(path.join(dir, 'old.db'));
      // A database as the earlier release left it: only the first migration applied.
      migrateDb(db);
      db.$client.exec('DROP TABLE change_counters');
      for (const t of db.$client.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as { name: string }[]) db.$client.exec(`DROP TRIGGER \`${t.name}\``);
      db.$client.exec('DELETE FROM __drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM __drizzle_migrations)');
      db.$client.exec("INSERT INTO requests (type, table_no) VALUES ('bill', '1')");
      migrateDb(db);
      db.$client.exec("INSERT INTO requests (type, table_no) VALUES ('bill', '2')");
      expect(db.$client.prepare("SELECT version FROM change_counters WHERE topic = 'requests'").get()).toEqual({ version: 1 });
      expect(db.$client.prepare('SELECT count(*) AS n FROM requests').get()).toEqual({ n: 2 });
      db.$client.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
