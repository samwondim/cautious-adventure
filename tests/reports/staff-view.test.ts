import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loginLog } from '../../src/db/schema';
import { LOGIN_LOG_LIMIT, listLoginLog, listStaff, staffCards } from '../../src/server/domain/staff-view';
import { createTestApp, T0, type TestApp } from '../helpers/app';

let app: TestApp;
const admin = { id: 1, role: 'admin' as const };
beforeEach(() => {
  app = createTestApp();
});
afterEach(() => app.cleanup());

const at = (ms: number) => new Date(T0.getTime() - ms).toISOString();
const add = (event: 'login' | 'logout' | 'failed', when: string) => app.db.insert(loginLog).values({ event, at: when, username: 'x' }).run();

describe('staff view reads', () => {
  it('count the last 24 hours exactly, to the millisecond', () => {
    add('login', at(24 * 3600_000 - 1)); // inside
    add('login', at(24 * 3600_000)); // exactly 24 h ago: inside (the window is inclusive of its start)
    add('login', at(24 * 3600_000 + 1)); // outside
    add('failed', at(1000));
    add('logout', at(1000));
    expect(staffCards(app, admin)).toMatchObject({ logins24h: 2, failed24h: 1 });
  });

  it('list active accounts first, then by name ignoring case, and never deleted accounts', () => {
    app.addStaff({ name: 'zed', role: 'cashier' });
    app.addStaff({ name: 'Abel', role: 'waitress' });
    app.addStaff({ name: 'Asleep', role: 'cashier', active: false });
    app.addStaff({ name: 'Gone', role: 'cashier', deleted: true });
    app.addStaff({ name: 'Nopin', role: 'cashier', pin: null, active: false });
    const rows = listStaff(app, admin);
    expect(rows.map((r) => r.name)).toEqual(['Abel', 'zed', 'Asleep', 'Nopin']);
    expect(rows.find((r) => r.name === 'Nopin')!.hasPin).toBe(false);
    expect(staffCards(app, admin)).toMatchObject({ accounts: 4, activeAccounts: 2 });
  });

  it('list the newest entries first, up to the limit, with the real total', () => {
    for (let i = 0; i < LOGIN_LOG_LIMIT + 5; i++) add('failed', at(i * 1000));
    const view = listLoginLog(app, admin, 'failed');
    expect(view.total).toBe(LOGIN_LOG_LIMIT + 5);
    expect(view.rows).toHaveLength(LOGIN_LOG_LIMIT);
    expect(view.rows[0]!.at > view.rows[1]!.at).toBe(true);
  });

  it('are for the admin only', () => {
    for (const role of ['cashier', 'waitress', 'kitchen'] as const) {
      expect(() => listStaff(app, { id: 2, role })).toThrow(expect.objectContaining({ code: 'not_allowed' }));
      expect(() => staffCards(app, { id: 2, role })).toThrow(expect.objectContaining({ code: 'not_allowed' }));
      expect(() => listLoginLog(app, { id: 2, role }, 'all')).toThrow(expect.objectContaining({ code: 'not_allowed' }));
    }
  });
});
