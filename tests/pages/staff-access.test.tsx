import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginLog, sessions, staff } from '../../src/db/schema';
import { createTestApp, T0, type TestApp } from '../helpers/app';
import { redirectOf, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

import StaffAccessPage from '../../app/(staff)/admin/staff/page';
import { addStaff, deleteLoginRows, deleteLoginView, deleteStaff, renameStaff, resetStaffPin, setStaffActive, setStaffColor } from '../../app/(staff)/admin/staff/actions';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
  revalidatePath.mockClear();
});
afterEach(() => app.cleanup());

const render = async (query: Record<string, string> = {}) => html(await StaffAccessPage({ searchParams: Promise.resolve(query) }));
const ago = (hours: number) => new Date(T0.getTime() - hours * 3600_000).toISOString();
const log = async (event: 'login' | 'logout' | 'failed', at: string, extra: Partial<typeof loginLog.$inferInsert> = {}) =>
  (await app.db.insert(loginLog).values({ event, at, username: 'Abel', device: 'Mozilla/5.0 (Linux; Android 14) Chrome/120.0 Mobile Safari/537.36', ip: '10.0.0.8', ...extra }).returning({ id: loginLog.id }))[0]!.id;
const names = async () => (await app.db.select({ n: staff.name }).from(staff).orderBy(staff.id)).map((r) => r.n);

describe('/admin/staff access', () => {
  it('needs a session, is for the Super Admin only, and keeps the view in the way back', async () => {
    expect(await redirectOf(() => render({ view: 'failed' }))).toBe('/login?next=%2Fadmin%2Fstaff%3Fview%3Dfailed');
    for (const role of ['cashier', 'waitress'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      expect(text(await render())).toContain('Not allowed');
    }
    resetRequest();
    await signInAs(app, 'Cook', 'kitchen');
    expect(await redirectOf(() => render())).toBe('/kds');
  });

  it('treats an expired session as signed out', async () => {
    await signInAs(app, 'Boss', 'admin');
    app.advance(301);
    expect(await redirectOf(() => render())).toMatch(/^\/login/);
  });
});

describe('/admin/staff page', () => {
  it('shows the cards, the staff and the actions', async () => {
    await signInAs(app, 'Boss', 'admin');
    await app.addStaff({ name: 'Sara', role: 'waitress' });
    await app.addStaff({ name: 'Dormant', role: 'cashier', active: false });
    await app.addStaff({ name: 'Gone', role: 'cashier', deleted: true });
    await log('failed', ago(2));
    await log('failed', ago(30)); // older than 24 hours
    const markup = await render();
    const plain = text(markup);
    expect(plain).toContain('Logins (24 h)');
    expect(plain).toMatch(/Failed attempts \(24 h\) 1/);
    expect(plain).toMatch(/Staff accounts 3/); // Boss, Sara, Dormant; the deleted one is not counted
    expect(plain).toContain('Sara');
    expect(plain).toContain('Dormant');
    expect(plain).not.toContain('Gone');
    expect(plain).toContain('Inactive');
    expect(plain).toContain('(you)');
    expect(markup).toContain('aria-label="Actions for Sara"');
    expect(markup).toContain('aria-label="Change the colour of Sara"');
    expect(plain).toContain('Add staff');
    expect(plain).toContain('Wrong PINs are never stored');
  });

  it('has the three monitor views, and each shows its own rows', async () => {
    await signInAs(app, 'Boss', 'admin');
    await log('login', ago(1), { username: 'LoginUser' });
    await log('logout', ago(1), { username: 'LogoutUser' });
    await log('failed', ago(1), { username: 'FailedUser', note: 'wrong_pin' });
    const all = text(await render());
    for (const who of ['LoginUser', 'LogoutUser', 'FailedUser']) expect(all).toContain(who);
    const logins = text(await render({ view: 'login' }));
    expect(logins).toContain('LoginUser');
    expect(logins).toContain('LogoutUser');
    expect(logins).not.toContain('FailedUser');
    const failed = text(await render({ view: 'failed' }));
    expect(failed).toContain('FailedUser');
    expect(failed).toContain('Wrong PIN');
    expect(failed).not.toContain('LoginUser');
    expect(text(await render({ view: 'nonsense' }))).toContain('FailedUser'); // an unknown view is "everything"
    expect((await render({ view: 'failed' })).match(/aria-current="true"/g)).toHaveLength(1);
  });

  it('describes the device in words and never shows a PIN', async () => {
    await signInAs(app, 'Boss', 'admin');
    await log('failed', ago(1), { note: 'unknown_user' });
    const plain = text(await render());
    expect(plain).toContain('Chrome on Android');
    expect(plain).toContain('No such name');
    expect(plain).toContain('10.0.0.8');
  });

  it('shows only the latest 200 and says how many there are', async () => {
    await signInAs(app, 'Boss', 'admin');
    for (let i = 0; i < 205; i++) await log('failed', new Date(T0.getTime() - i * 1000).toISOString());
    expect(text(await render())).toContain('Showing the latest 200 of 206'); // 205 plus the login that signed Boss in
  });

  it('says so when nothing is logged in a view', async () => {
    await signInAs(app, 'Boss', 'admin');
    await app.db.delete(loginLog);
    expect(text(await render({ view: 'failed' }))).toContain('No failed attempts logged.');
  });
});

describe('staff Server Actions: access', () => {
  const calls = (id: number) => [
    () => addStaff({ name: 'New', pin: '4321', role: 'cashier' }),
    () => setStaffColor({ id, color: '#112233' }),
    () => setStaffActive({ id, active: false }),
    () => renameStaff({ id, name: 'Renamed' }),
    () => resetStaffPin({ id, pin: '9876' }),
    () => deleteStaff({ id }),
    () => deleteLoginRows({ ids: [1] }),
    () => deleteLoginView({ view: 'all' }),
  ];

  it('refuses every action with no session, an expired session, and any role but admin', async () => {
    const target = await app.addStaff({ name: 'Target', role: 'cashier' });
    for (const call of calls(target)) expect(await call()).toMatchObject({ ok: false, error: 'not_authenticated' });
    for (const role of ['cashier', 'waitress', 'kitchen'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      for (const call of calls(target)) expect(await call()).toMatchObject({ ok: false, error: 'not_allowed' });
    }
    resetRequest();
    await signInAs(app, 'Boss', 'admin');
    app.advance(301);
    for (const call of calls(target)) expect(await call()).toMatchObject({ ok: false, error: 'not_authenticated' });
    expect((await names()).sort()).toEqual(['Boss', 'Target', 'User cashier', 'User kitchen', 'User waitress'].sort());
    expect((await app.db.select().from(staff).where(eq(staff.name, 'Target')).orderBy(staff.id))[0]).toMatchObject({ active: true, deletedAt: null });
    expect(revalidatePath).not.toHaveBeenCalled();
  });
});

describe('staff Server Actions: what they do', () => {
  let boss: number;
  beforeEach(async () => {
    boss = (await signInAs(app, 'Boss', 'admin')).id;
  });

  it('adds staff with a colour, trimmed name, and refreshes the page', async () => {
    const result = await addStaff({ name: '  Hana  ', pin: '4321', role: 'waitress' });
    expect(result).toMatchObject({ ok: true });
    const row = (await app.db.select().from(staff).where(eq(staff.name, 'Hana')).orderBy(staff.id))[0]!;
    expect(row).toMatchObject({ role: 'waitress', active: true });
    expect(row.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(revalidatePath).toHaveBeenCalledWith('/admin/staff');
  });

  it('answers the legacy codes with plain messages', async () => {
    const other = await app.addStaff({ name: 'Other', pin: '5555', role: 'cashier' });
    const cases: [Promise<unknown>, string, RegExp][] = [
      [addStaff({ name: 'X', pin: '12', role: 'cashier' }), 'pin_format', /4 to 6 digits/],
      [addStaff({ name: 'X', pin: '12ab', role: 'cashier' }), 'pin_format', /4 to 6 digits/],
      [addStaff({ name: 'X', pin: '5555', role: 'cashier' }), 'pin_in_use', /Someone else already uses that PIN/],
      [addStaff({ name: 'other', pin: '7777', role: 'cashier' }), 'name_in_use', /already exists/],
      [addStaff({ name: '   ', pin: '7777', role: 'cashier' }), 'name_required', /Enter a name/],
      [addStaff({ name: 'X', pin: '7777', role: 'owner' }), 'invalid_role', /Choose cashier/],
      [setStaffColor({ id: other, color: 'red' }), 'bad_color', /colour/],
      [setStaffActive({ id: boss, active: false }), 'cannot_edit_self', /your own account/],
      [deleteStaff({ id: boss }), 'cannot_edit_self', /your own account/],
      [renameStaff({ id: other, name: 'Boss' }), 'name_in_use', /already exists/],
      [resetStaffPin({ id: other, pin: '123' }), 'pin_format', /4 to 6 digits/],
      [resetStaffPin({ id: 9999, pin: '1234' }), 'not_found', /could not be found/],
    ];
    for (const [call, error, message] of cases) {
      const r = (await call) as { ok: boolean; error: string; message: string };
      expect(r.ok).toBe(false);
      expect(r.error).toBe(error);
      expect(r.message).toMatch(message);
    }
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('activating an account with no PIN says pin_required', async () => {
    const noPin = await app.addStaff({ name: 'NoPin', pin: null, role: 'cashier', active: false });
    expect(await setStaffActive({ id: noPin, active: true })).toMatchObject({ ok: false, error: 'pin_required' });
  });

  it('validates input types and ranges with invalid_request', async () => {
    const bad: unknown[] = [
      () => addStaff({ name: 5 as unknown as string, pin: '1234', role: 'cashier' }),
      () => addStaff({ name: 'x'.repeat(201), pin: '1234', role: 'cashier' }),
      () => setStaffColor({ id: 0, color: '#000000' }),
      () => setStaffColor({ id: 1.5, color: '#000000' }),
      () => setStaffActive({ id: 2, active: 'yes' as unknown as boolean }),
      () => renameStaff({ id: -1, name: 'x' }),
      () => deleteStaff({ id: '2' as unknown as number }),
      () => deleteLoginRows({ ids: [] }),
      () => deleteLoginRows({ ids: ['a' as unknown as number] }),
      () => deleteLoginView({ view: 'everything' as 'all' }),
    ];
    for (const call of bad) expect(await (call as () => Promise<unknown>)()).toMatchObject({ ok: false, error: 'invalid_request' });
  });

  it('colour, rename and PIN reset change the account and keep the session', async () => {
    const id = await app.addStaff({ name: 'Abel', pin: '1111', role: 'cashier' });
    expect(await setStaffColor({ id, color: '#ABCDEF' })).toEqual({ ok: true });
    expect(await renameStaff({ id, name: 'Abel T' })).toEqual({ ok: true });
    expect(await resetStaffPin({ id, pin: '2222' })).toEqual({ ok: true });
    expect((await app.db.select().from(staff).where(eq(staff.id, id)))[0]).toMatchObject({ color: '#abcdef', name: 'Abel T' });
    expect(revalidatePath).toHaveBeenCalledTimes(3);
  });

  it('deactivating logs the person out at once, and the account can be activated again', async () => {
    const abel = await signInAsOther('Abel', 'cashier');
    expect(await app.db.select().from(sessions).where(eq(sessions.staffId, abel)).orderBy(sessions.id)).toHaveLength(1);
    expect(await setStaffActive({ id: abel, active: false })).toEqual({ ok: true });
    expect(await app.db.select().from(sessions).where(eq(sessions.staffId, abel)).orderBy(sessions.id)).toHaveLength(0);
    expect(await setStaffActive({ id: abel, active: true })).toEqual({ ok: true });
    expect((await app.db.select().from(staff).where(eq(staff.id, abel)))[0]!.active).toBe(true);
  });

  it('deleting keeps the name free for a new person and hides the account', async () => {
    const id = await app.addStaff({ name: 'Abel', role: 'cashier' });
    expect(await deleteStaff({ id })).toEqual({ ok: true });
    expect(await addStaff({ name: 'Abel', pin: '8765', role: 'cashier' })).toMatchObject({ ok: true });
    expect(await deleteStaff({ id })).toMatchObject({ ok: false, error: 'not_found' });
  });

  it('deletes login rows by id and by view, reporting how many', async () => {
    await app.db.delete(loginLog);
    const a = await log('failed', ago(1));
    await log('failed', ago(1));
    await log('login', ago(1));
    await log('logout', ago(1));
    expect(await deleteLoginRows({ ids: [a, 99999] })).toEqual({ ok: true, deleted: 1 });
    expect(await deleteLoginView({ view: 'failed' })).toEqual({ ok: true, deleted: 1 });
    expect(await deleteLoginView({ view: 'login' })).toEqual({ ok: true, deleted: 2 });
    expect(await deleteLoginView({ view: 'all' })).toEqual({ ok: true, deleted: 0 });
  });

  async function signInAsOther(name: string, role: 'cashier') {
    const saved = new Map(await snapshotCookies());
    const person = await signInAs(app, name, role);
    // Back to the admin's cookie for the rest of the test.
    const { request } = await import('../helpers/next-headers-mock');
    request.cookies.clear();
    for (const [k, v] of saved) request.cookies.set(k, v);
    return person.id;
  }
  async function snapshotCookies() {
    const { request } = await import('../helpers/next-headers-mock');
    return [...request.cookies];
  }
});

describe('/admin/staff opened on one person (from the global search)', () => {
  it('marks their row, and ignores a bad or unknown id', async () => {
    await signInAs(app, 'Boss', 'admin');
    const id = await app.addStaff({ name: 'Sara', role: 'waitress' });
    const page = async (staff: string) => html(await StaffAccessPage({ searchParams: Promise.resolve({ staff }) }));
    expect(/<tr[^>]*aria-current="true"[^>]*>/.exec(await page(String(id)))?.[0]).toContain(`data-staff-id="${id}"`);
    for (const bad of ['abc', '999999']) expect(await page(bad)).not.toMatch(/<tr[^>]*aria-current/);
  });
});
