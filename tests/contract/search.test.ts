/** `GET /api/v1/search` (PORT_PLAN.md section 27): roles per group, what matches, and what never leaves the server. */
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { menuItems, orders, staff } from '../../src/db/schema';
import { createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, type Person } from '../helpers/people';
import { addCategory, addCompletedOrder, addMenuItem, addOrder } from '../helpers/seed';
import { v1 } from '../helpers/v1';

let app: TestApp;
let admin: Person, cashier: Person, waitress: Person, kitchen: Person;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'Boss', 'admin', '9999');
  cashier = await addAndLogin(app, 'Elias', 'cashier', '1111');
  waitress = await addAndLogin(app, 'Netsi', 'waitress', '2222');
  kitchen = await addAndLogin(app, 'Cook', 'kitchen', '3333');
  await addCategory(app, 'Food', 0);
});
afterEach(() => app.cleanup());

const search = async (who: Person | null, q: string) => (await v1('GET', 'search', who, { query: `q=${encodeURIComponent(q)}` })).body;
const ids = (list: { id: number }[]) => list.map((x) => x.id);
const names = (list: { name: string }[]) => list.map((x) => x.name);
const done = (table: string, completedAt = '2026-12-21T09:00:00.000Z') => addCompletedOrder(app, { table, completedAt, pay: [['Cash', 5000]] });

describe('who may search', () => {
  it('refuses a visitor, a waitress and the kitchen', async () => {
    expect((await v1('GET', 'search', null, { query: 'q=ab' })).status).toBe(401);
    expect((await search(waitress, 'ab')).error).toBe('not_allowed');
    expect((await search(kitchen, 'ab')).error).toBe('not_allowed');
  });

  it('gives the admin every group and the cashier orders only', async () => {
    await done('Netsi table');
    await addMenuItem(app, { name: 'Netsi special', category: 'Food' });
    const all = await search(admin, 'netsi');
    expect([all.orders.length, all.staff.length, all.menu.length]).toEqual([1, 1, 1]);
    const some = await search(cashier, 'netsi');
    expect([some.orders.length, some.staff, some.menu]).toEqual([1, [], []]);
  });
});

describe('orders', () => {
  it('finds a number as an order or a table label, that order first; #number means the order number', async () => {
    const first = await done('9');
    const second = await done(String(first), '2026-12-21T10:00:00.000Z');
    expect(ids((await search(admin, String(first))).orders)).toEqual([first, second]);
    expect(ids((await search(admin, `#${first}`)).orders)).toEqual([first]);
  });

  it('matches a number against the whole table label, and text against its start, newest first', async () => {
    const five = await done('5');
    await done('15');
    const older = await addOrder(app, { table: 'Beu', createdAt: '2026-12-20T09:00:00.000Z' });
    const newer = await addOrder(app, { table: 'beu 2', createdAt: '2026-12-21T09:00:00.000Z' });
    await addOrder(app, { table: 'Abeu' });
    expect(ids((await search(admin, '5')).orders)).toContain(five);
    expect((await search(admin, '5')).orders.map((o: { table_no: string }) => o.table_no)).not.toContain('15');
    expect(ids((await search(admin, 'BEU')).orders)).toEqual([newer, older]);
  });

  it('gives the amount, status, time and Addis day, and nothing else', async () => {
    const completed = await addCompletedOrder(app, { table: 'Z1', completedAt: '2026-12-20T22:30:00.000Z', pay: [['Cash', 6000]], tipCents: 1000 });
    const open = await addOrder(app, { table: 'Z2' });
    const cancelled = await addOrder(app, { table: 'Z3', status: 'cancelled' });
    await app.db.update(orders).set({ cancelledAt: '2026-12-19T09:00:00.000Z' }).where(eq(orders.id, cancelled));
    const rows = (await search(admin, 'z1')).orders.concat((await search(admin, 'z2')).orders, (await search(admin, 'z3')).orders);
    expect(rows).toEqual([
      { id: completed, table_no: 'Z1', amount_cents: 6000, status: 'completed', at: '2026-12-20T22:30:00.000Z', day: '2026-12-21' },
      { id: open, table_no: 'Z2', amount_cents: 5000, status: 'pending', at: '2026-12-21T08:00:00.000Z', day: '2026-12-21' },
      { id: cancelled, table_no: 'Z3', amount_cents: 5000, status: 'cancelled', at: '2026-12-19T09:00:00.000Z', day: '2026-12-19' },
    ]);
  });

  it('leaves out an order no screen shows: open with no items', async () => {
    await addOrder(app, { table: 'Empty', items: [] });
    expect((await search(admin, 'empty')).orders).toEqual([]);
  });
});

describe('matching and limits', () => {
  it('reads %, _ and \\ as themselves', async () => {
    await addMenuItem(app, { name: '100% Juice', category: 'Food' });
    await addMenuItem(app, { name: 'a_b', category: 'Food' });
    await addMenuItem(app, { name: 'back\\slash', category: 'Food' });
    await addMenuItem(app, { name: 'axb 1000', category: 'Food' });
    expect(names((await search(admin, '0%')).menu)).toEqual(['100% Juice']);
    expect(names((await search(admin, 'a_')).menu)).toEqual(['a_b']);
    expect(names((await search(admin, 'k\\s')).menu)).toEqual(['back\\slash']);
    expect((await search(admin, '%%')).menu).toEqual([]);
    await done('T%');
    expect((await search(admin, 'T%')).orders).toHaveLength(1);
    expect((await search(admin, '%_')).orders).toEqual([]);
  });

  it('returns at most five of each group', async () => {
    for (let i = 0; i < 7; i++) {
      await done('Full');
      await app.addStaff({ name: `Full ${i}` });
      await addMenuItem(app, { name: `Full ${i}`, category: 'Food' });
    }
    const res = await search(admin, 'full');
    expect([res.orders.length, res.staff.length, res.menu.length]).toEqual([5, 5, 5]);
  });

  it('leaves out deleted staff and menu items, and never sends a PIN hash', async () => {
    await app.addStaff({ name: 'Gone person', deleted: true });
    await app.addStaff({ name: 'Here person', role: 'waitress' });
    await addMenuItem(app, { name: 'Old person', category: 'Food', deletedAt: '2026-12-01T00:00:00.000Z' });
    const res = await search(admin, 'person');
    expect(names(res.staff)).toEqual(['Here person']);
    expect(res.menu).toEqual([]);
    expect(Object.keys(res.staff[0]).sort()).toEqual(['active', 'id', 'name', 'role']);
    const [hash] = await app.db.select({ h: staff.pinHash }).from(staff).where(eq(staff.name, 'Here person'));
    expect(JSON.stringify(res)).not.toContain(hash!.h!);
    expect((await app.db.select().from(menuItems)).length).toBe(1);
  });

  it('answers empty groups below the minimum, and survives a very long number or a control character', async () => {
    expect(await search(admin, 'a')).toEqual({ ok: true, orders: [], staff: [], menu: [] });
    expect((await search(admin, '9'.repeat(100))).ok).toBe(true);
    expect((await search(admin, 'a\u0000b')).ok).toBe(true);
  });
});
