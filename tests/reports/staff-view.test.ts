import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginLog } from '../../src/db/schema';
import { LOGIN_LOG_LIMIT, listLoginLog, listStaff, staffCards } from '../../src/server/domain/staff-view';
import { createTestApp, T0, type TestApp } from '../helpers/app';

let app: TestApp;
const admin = { id: 1, role: 'admin' as const };
beforeEach(async () => {
  app = await createTestApp();
});
afterEach(() => app.cleanup());

const at = (ms: number) => new Date(T0.getTime() - ms).toISOString();
const add = async (event: 'login' | 'logout' | 'failed', when: string) => await app.db.insert(loginLog).values({ event, at: when, username: 'x' });

describe('staff view reads', () => {
  it('count the last 24 hours exactly, to the millisecond', async () => {
    await add('login', at(24 * 3600_000 - 1)); // inside
    await add('login', at(24 * 3600_000)); // exactly 24 h ago: inside (the window is inclusive of its start)
    await add('login', at(24 * 3600_000 + 1)); // outside
    await add('failed', at(1000));
    await add('logout', at(1000));
    expect(await staffCards(app, admin)).toMatchObject({ logins24h: 2, failed24h: 1 });
  });

  it('list active accounts first, then by name ignoring case, and never deleted accounts', async () => {
    await app.addStaff({ name: 'zed', role: 'cashier' });
    await app.addStaff({ name: 'Abel', role: 'waitress' });
    await app.addStaff({ name: 'Asleep', role: 'cashier', active: false });
    await app.addStaff({ name: 'Gone', role: 'cashier', deleted: true });
    await app.addStaff({ name: 'Nopin', role: 'cashier', pin: null, active: false });
    const rows = await listStaff(app, admin);
    expect(rows.map((r) => r.name)).toEqual(['Abel', 'zed', 'Asleep', 'Nopin']);
    expect(rows.find((r) => r.name === 'Nopin')!.hasPin).toBe(false);
    expect(await staffCards(app, admin)).toMatchObject({ accounts: 4, activeAccounts: 2 });
  });

  it('list the newest entries first, up to the limit, with the real total', async () => {
    for (let i = 0; i < LOGIN_LOG_LIMIT + 5; i++) await add('failed', at(i * 1000));
    const view = await listLoginLog(app, admin, 'failed');
    expect(view.total).toBe(LOGIN_LOG_LIMIT + 5);
    expect(view.rows).toHaveLength(LOGIN_LOG_LIMIT);
    expect(view.rows[0]!.at > view.rows[1]!.at).toBe(true);
  });

  it('are for the admin only', async () => {
    for (const role of ['cashier', 'waitress', 'kitchen'] as const) {
      await expect(listStaff(app, { id: 2, role })).rejects.toThrow(expect.objectContaining({ code: 'not_allowed' }));
      await expect(staffCards(app, { id: 2, role })).rejects.toThrow(expect.objectContaining({ code: 'not_allowed' }));
      await expect(listLoginLog(app, { id: 2, role }, 'all')).rejects.toThrow(expect.objectContaining({ code: 'not_allowed' }));
    }
  });
});
