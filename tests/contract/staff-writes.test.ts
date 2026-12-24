import { eq } from 'drizzle-orm';
import bcrypt from 'bcryptjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginLog, sessions, staff } from '../../src/db/schema';
import { manageStaff } from '../../src/server/domain/staff-admin';
import { DomainError } from '../../src/server/domain/errors';
import { createTestApp, loginCall, T0, type TestApp } from '../helpers/app';
import { addAndLogin, get, post, type Person } from '../helpers/people';
import { addOrder } from '../helpers/seed';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, kitchen: Person;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'Owner', 'admin', '1111');
  cashier = await addAndLogin(app, 'cashier', 'cashier', '2222');
  netsi = await addAndLogin(app, 'netsi', 'waitress', '3333');
  kitchen = await addAndLogin(app, 'Kitchen', 'kitchen', '4444');
});
afterEach(() => app.cleanup());

const manage = (body: Record<string, unknown>, who: Person | null = admin) => post('staff_manage', who, body);
const row = async (id: number) => (await app.db.select().from(staff).where(eq(staff.id, id)))[0]!;
const byName = async (name: string) => (await app.db.select().from(staff).where(eq(staff.name, name)).orderBy(staff.id))[0];
const sessionCount = async (id: number) => (await app.db.select().from(sessions).where(eq(sessions.staffId, id)).orderBy(sessions.id)).length;
/** The legacy page reads these codes from `ERR` in admin.js. */
const failure = (res: Awaited<ReturnType<typeof manage>>) => res.body.error;

describe('access', () => {
  it('is for the admin only', async () => {
    for (const who of [cashier, netsi, kitchen]) expect(failure(await manage({ action: 'add', name: 'X', pin: '5555', role: 'cashier' }, who))).toBe('not_allowed');
    expect(failure(await manage({ action: 'add', name: 'X', pin: '5555', role: 'cashier' }, null))).toBe('not_authenticated');
    expect(await byName('X')).toBeUndefined();
  });

  it('answers invalid_request for an unknown action or a malformed body', async () => {
    expect(failure(await manage({ action: 'promote', id: 1 }))).toBe('invalid_request');
    expect(failure(await manage({ action: 'delete' }))).toBe('invalid_request');
    expect(failure(await manage({}))).toBe('invalid_request');
  });
});

describe('add', () => {
  it('creates an active account that can log in, in each role, with a colour', async () => {
    for (const [i, role] of ['admin', 'cashier', 'waitress', 'kitchen'].entries()) {
      const pin = String(5000 + i);
      const res = await manage({ action: 'add', name: `New ${role}`, pin, role });
      expect(res.body).toEqual({ ok: true, id: expect.any(Number) });
      expect(await row(res.body.id as number)).toMatchObject({ name: `New ${role}`, role, active: true, deletedAt: null, color: expect.stringMatching(/^#[0-9a-f]{6}$/) });
      expect((await loginCall(`New ${role}`, pin)).body.ok).toBe(true);
    }
  });

  it('stores a bcrypt hash, never the PIN', async () => {
    const res = await manage({ action: 'add', name: 'Sara', pin: '654321', role: 'waitress' });
    const hash = (await row(res.body.id as number)).pinHash!;
    expect(hash).not.toContain('654321');
    expect(bcrypt.compareSync('654321', hash)).toBe(true);
  });

  it('gives different colours to the first accounts', async () => {
    const colours = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const res = await manage({ action: 'add', name: `S${i}`, pin: `70${i}0`, role: 'waitress' });
      colours.add((await row(res.body.id as number)).color!);
    }
    expect(colours.size).toBe(5);
  });

  it('answers name_required for a blank name', async () => {
    for (const name of ['', '   ']) expect(failure(await manage({ action: 'add', name, pin: '5555', role: 'cashier' }))).toBe('name_required');
  });

  it('answers name_in_use for a name already taken, ignoring case', async () => {
    for (const name of ['cashier', 'CASHIER', ' Cashier ']) {
      expect(await manage({ action: 'add', name, pin: '5555', role: 'cashier' })).toMatchObject({ status: 400, body: { ok: false, error: 'name_in_use' } });
    }
  });

  it('answers pin_format and pin_in_use', async () => {
    for (const pin of ['123', '1234567', 'abcd', '12 34', '']) expect(failure(await manage({ action: 'add', name: 'X', pin, role: 'cashier' }))).toBe('pin_format');
    expect(failure(await manage({ action: 'add', name: 'X', pin: '2222', role: 'cashier' }))).toBe('pin_in_use');
    expect(await byName('X')).toBeUndefined();
  });

  it('answers invalid_role for a role that does not exist', async () => {
    for (const role of ['owner', '', 'ADMIN']) expect(failure(await manage({ action: 'add', name: 'X', pin: '5555', role }))).toBe('invalid_role');
  });
});

describe('set_color', () => {
  it('sets a hex colour, and answers bad_color or not_found otherwise', async () => {
    expect((await manage({ action: 'set_color', id: netsi.id, color: '#AA00ff' })).body).toEqual({ ok: true });
    expect((await row(netsi.id)).color).toBe('#aa00ff');
    for (const color of ['red', '#fff', '#12345g', '']) expect(failure(await manage({ action: 'set_color', id: netsi.id, color }))).toBe('bad_color');
    expect(failure(await manage({ action: 'set_color', id: 9999, color: '#aa00ff' }))).toBe('not_found');
  });
});

describe('set_active', () => {
  it('deactivates an account and ends its sessions at once', async () => {
    expect(await sessionCount(cashier.id)).toBe(1);
    expect((await manage({ action: 'set_active', id: cashier.id, active: false })).body).toEqual({ ok: true });
    expect((await row(cashier.id)).active).toBe(false);
    expect(await sessionCount(cashier.id)).toBe(0);
    expect((await get('get_menu', cashier)).body.error).toBe('not_authenticated');
    expect((await loginCall('cashier', '2222')).body.error).toBe('invalid_login');
  });

  it('activates an account that has a PIN', async () => {
    await manage({ action: 'set_active', id: cashier.id, active: false });
    expect((await manage({ action: 'set_active', id: cashier.id, active: true })).body).toEqual({ ok: true });
    expect((await loginCall('cashier', '2222')).body.ok).toBe(true);
  });

  it('answers pin_required when the account has no PIN yet (imported accounts)', async () => {
    const imported = await app.addStaff({ name: 'Belete', role: 'cashier', pin: null, active: false });
    expect(await manage({ action: 'set_active', id: imported, active: true })).toMatchObject({ status: 400, body: { ok: false, error: 'pin_required' } });
    expect((await row(imported)).active).toBe(false);
    expect((await manage({ action: 'reset_pin', id: imported, pin: '8080' })).body.ok).toBe(true);
    expect((await manage({ action: 'set_active', id: imported, active: true })).body.ok).toBe(true);
    expect((await loginCall('Belete', '8080')).body.ok).toBe(true);
  });

  it('answers cannot_edit_self when the admin deactivates her own account', async () => {
    expect(failure(await manage({ action: 'set_active', id: admin.id, active: false }))).toBe('cannot_edit_self');
    expect((await row(admin.id)).active).toBe(true);
  });

  it('answers not_found for an unknown or deleted account', async () => {
    const gone = await app.addStaff({ name: 'Gone', role: 'waitress', deleted: true });
    for (const id of [9999, gone]) expect(failure(await manage({ action: 'set_active', id, active: true }))).toBe('not_found');
  });

  it('may deactivate another admin while one more stays active', async () => {
    const second = await app.addStaff({ name: 'Second', role: 'admin', pin: '9999' });
    expect((await manage({ action: 'set_active', id: second, active: false })).body.ok).toBe(true);
  });
});

describe('rename', () => {
  it('renames, keeps the old name on past orders, and the new name works at login', async () => {
    const order = await addOrder(app, { waiterId: netsi.id, waiterName: 'netsi' });
    expect((await manage({ action: 'rename', id: netsi.id, name: '  Netsanet  ' })).body).toEqual({ ok: true });
    expect((await row(netsi.id)).name).toBe('Netsanet');
    expect((await loginCall('Netsanet', '3333')).body.ok).toBe(true);
    expect((await app.db.query.orders.findFirst({ where: (o, { eq: is }) => is(o.id, order) }))!.waiterName).toBe('netsi');
  });

  it('allows a change of case on the same account, and answers name_in_use for someone else\'s name', async () => {
    expect((await manage({ action: 'rename', id: netsi.id, name: 'NETSI' })).body.ok).toBe(true);
    expect(failure(await manage({ action: 'rename', id: netsi.id, name: 'CASHIER' }))).toBe('name_in_use');
  });

  it('answers name_required and not_found', async () => {
    expect(failure(await manage({ action: 'rename', id: netsi.id, name: '  ' }))).toBe('name_required');
    expect(failure(await manage({ action: 'rename', id: 9999, name: 'Someone' }))).toBe('not_found');
  });
});

describe('reset_pin', () => {
  it('changes the PIN: the new one works and the old one does not', async () => {
    expect((await manage({ action: 'reset_pin', id: cashier.id, pin: '7777' })).body).toEqual({ ok: true });
    expect((await loginCall('cashier', '2222')).body.error).toBe('invalid_login');
    expect((await loginCall('cashier', '7777')).body.ok).toBe(true);
  });

  it('answers pin_format, pin_in_use and not_found, and lets someone keep their own PIN', async () => {
    expect(failure(await manage({ action: 'reset_pin', id: cashier.id, pin: '12' }))).toBe('pin_format');
    expect(failure(await manage({ action: 'reset_pin', id: cashier.id, pin: '3333' }))).toBe('pin_in_use');
    expect((await manage({ action: 'reset_pin', id: cashier.id, pin: '2222' })).body.ok).toBe(true);
    expect(failure(await manage({ action: 'reset_pin', id: 9999, pin: '8888' }))).toBe('not_found');
  });
});

describe('delete', () => {
  it('soft-deletes: the account is kept, cannot log in, loses its sessions, and its name can be used again', async () => {
    const order = await addOrder(app, { waiterId: netsi.id, waiterName: 'netsi' });
    expect((await manage({ action: 'delete', id: netsi.id })).body).toEqual({ ok: true });
    expect(await row(netsi.id)).toMatchObject({ active: false, deletedAt: T0.toISOString() });
    expect(await sessionCount(netsi.id)).toBe(0);
    expect((await get('get_orders', netsi)).body.error).toBe('not_authenticated');
    expect((await loginCall('netsi', '3333')).body.error).toBe('invalid_login');
    expect((await app.db.query.orders.findFirst({ where: (o, { eq: is }) => is(o.id, order) }))!).toMatchObject({ waiterId: netsi.id, waiterName: 'netsi' });
    expect(((await get('get_waiters', admin)).body.waiters as unknown[])).toEqual([]);
    expect((await manage({ action: 'add', name: 'netsi', pin: '3333', role: 'waitress' })).body.ok).toBe(true);
    expect(failure(await manage({ action: 'rename', id: netsi.id, name: 'x' }))).toBe('not_found');
  });

  it('answers cannot_edit_self and not_found', async () => {
    expect(failure(await manage({ action: 'delete', id: admin.id }))).toBe('cannot_edit_self');
    expect((await row(admin.id)).deletedAt).toBeNull();
    expect(failure(await manage({ action: 'delete', id: 9999 }))).toBe('not_found');
    await manage({ action: 'delete', id: cashier.id });
    expect(failure(await manage({ action: 'delete', id: cashier.id }))).toBe('not_found');
  });

  it('may delete another admin while one more stays active', async () => {
    const second = await app.addStaff({ name: 'Second', role: 'admin', pin: '9999' });
    expect((await manage({ action: 'delete', id: second })).body.ok).toBe(true);
  });
});

describe('the last-admin guard', () => {
  // A logged-in admin is itself an active admin, so this only fires if the guard is reached some other way. The domain function is called directly.
  const ghost = { id: 99999, name: 'ghost', role: 'admin' as const };

  it('answers cannot_delete_admin when deleting or deactivating the only active admin', async () => {
    for (const action of [{ action: 'delete' as const, id: admin.id }, { action: 'set_active' as const, id: admin.id, active: false }]) {
      await expect(manageStaff(app, ghost, action)).rejects.toMatchObject({ code: 'cannot_delete_admin' });
    }
    expect(await row(admin.id)).toMatchObject({ active: true, deletedAt: null });
    expect(await manageStaff(app, ghost, { action: 'set_active', id: cashier.id, active: false })).toEqual({});
  });

  it('is an ordinary DomainError', async () => {
    await expect(manageStaff(app, ghost, { action: 'delete', id: admin.id })).rejects.toBeInstanceOf(DomainError);
  });
});

describe('login_log_delete', () => {
  const seedLog = async () => {
    const events = ['login', 'logout', 'failed', 'login', 'failed'] as const;
    const ids: number[] = [];
    for (const event of events) ids.push((await app.db.insert(loginLog).values({ event, username: 'x' }).returning({ id: loginLog.id }))[0]!.id);
    return ids;
  };
  const remaining = async () => (await app.db.select({ event: loginLog.event }).from(loginLog).orderBy(loginLog.id)).map((r) => r.event);
  const del = (body: unknown, who: Person | null = admin) => post('login_log_delete', who, body);

  beforeEach(async () => await app.db.delete(loginLog)); // drop the rows made by the logins in setup

  it('deletes the rows with the given ids', async () => {
    const ids = await seedLog();
    expect((await del({ ids: [ids[0], ids[2]] })).body).toEqual({ ok: true, deleted: 2 });
    expect(await remaining()).toEqual(['logout', 'login', 'failed']);
  });

  it('deletes every row of the "all" view', async () => {
    await seedLog();
    expect((await del({ all: true, view: 'all' })).body).toEqual({ ok: true, deleted: 5 });
    expect(await remaining()).toEqual([]);
  });

  it('deletes only the failed rows for the "failed" view, and the login and logout rows for the "login" view', async () => {
    await seedLog();
    expect((await del({ all: true, view: 'failed' })).body.deleted).toBe(2);
    expect(await remaining()).toEqual(['login', 'logout', 'login']);
    expect((await del({ all: true, view: 'login' })).body.deleted).toBe(3);
    expect(await remaining()).toEqual([]);
  });

  it('treats a missing view as "all"', async () => {
    await seedLog();
    expect((await del({ all: true })).body.deleted).toBe(5);
  });

  it('is for the admin only', async () => {
    await seedLog();
    for (const who of [cashier, netsi, kitchen]) expect((await del({ all: true, view: 'all' }, who)).body.error).toBe('not_allowed');
    expect((await del({ all: true, view: 'all' }, null)).body.error).toBe('not_authenticated');
    expect(await remaining()).toHaveLength(5);
  });

  it('answers invalid_request for an empty id list, a bad view, or `all` that is not true', async () => {
    await seedLog();
    for (const body of [{ ids: [] }, { all: true, view: 'everything' }, { all: false }, {}, { ids: ['x'] }]) expect((await del(body)).body.error).toBe('invalid_request');
    expect(await remaining()).toHaveLength(5);
  });

  it('reports 0 deleted for an id that does not exist', async () => {
    expect((await del({ ids: [999999] })).body).toEqual({ ok: true, deleted: 0 });
  });
});
