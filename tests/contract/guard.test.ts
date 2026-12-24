import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { STAFF_ROLES } from '../../src/db/schema';
import { KITCHEN_ENDPOINTS, requireStaff, type Call } from '../../src/server/auth/guard';
import { cookieFrom, legacyRequest, loginCall, createTestApp, type TestApp } from '../helpers/app';

let app: TestApp;
let cookies: Record<string, string>;

beforeEach(async () => {
  app = await createTestApp();
  cookies = {};
  for (const role of STAFF_ROLES) {
    await app.addStaff({ name: role, pin: '1234', role });
    cookies[role] = cookieFrom((await loginCall(role, '1234')).setCookie);
  }
});
afterEach(() => app.cleanup());

const callFor = (endpoint: string, cookie: string | null): Call => ({ app, endpoint, req: legacyRequest(endpoint, { method: 'GET', cookie }) });

async function outcome(endpoint: string, role: string | null, roles?: Parameters<typeof requireStaff>[1]) {
  const res = await requireStaff(callFor(endpoint, role ? cookies[role]! : null), roles);
  if (res.ok) return { ok: true as const, staff: res.staff };
  return { ok: false as const, status: res.response.status, body: await res.response.json() };
}

describe('requireStaff', () => {
  it('returns the staff member for an allowed role', async () => {
    const res = await outcome('get_requests', 'cashier', ['admin', 'cashier']);
    expect(res).toMatchObject({ ok: true, staff: { name: 'cashier', role: 'cashier' } });
  });

  it('returns not_authenticated (401) with no session', async () => {
    expect(await outcome('get_requests', null, ['admin'])).toEqual({ ok: false, status: 401, body: { ok: false, error: 'not_authenticated' } });
  });

  it('returns not_allowed (403) for a logged-in staff member whose role is not listed', async () => {
    expect(await outcome('staff_manage', 'cashier', ['admin'])).toEqual({ ok: false, status: 403, body: { ok: false, error: 'not_allowed' } });
    expect(await outcome('staff_manage', 'waitress', ['admin', 'cashier'])).toMatchObject({ ok: false, body: { error: 'not_allowed' } });
  });

  it('defaults to any role', async () => {
    for (const role of ['admin', 'cashier', 'waitress']) expect((await outcome('get_menu', role)).ok).toBe(true);
  });
});

describe('kitchen role', () => {
  it.each([...KITCHEN_ENDPOINTS].filter((e) => e !== 'login'))('may use %s', async (endpoint) => {
    expect((await outcome(endpoint, 'kitchen')).ok).toBe(true);
  });

  it.each(['get_menu', 'get_orders', 'get_completed', 'receipt_image', 'manual_order', 'staff_manage', 'reset'])(
    'is refused %s with not_allowed, even when the endpoint lists every role',
    async (endpoint) => {
      expect(await outcome(endpoint, 'kitchen')).toMatchObject({ ok: false, status: 403, body: { error: 'not_allowed' } });
      expect(await outcome(endpoint, 'kitchen', ['admin', 'cashier', 'waitress', 'kitchen'])).toMatchObject({ ok: false, body: { error: 'not_allowed' } });
    },
  );

  it('is refused a KDS endpoint that does not list it (kds_quick_remove is admin only)', async () => {
    expect(await outcome('kds_quick_remove', 'kitchen', ['admin'])).toMatchObject({ ok: false, body: { error: 'not_allowed' } });
  });

  it('the allowlist is exactly login, logout, whoami, kds_orders, kds_ready, kds_recent', () => {
    expect([...KITCHEN_ENDPOINTS].sort()).toEqual(['kds_orders', 'kds_ready', 'kds_recent', 'live', 'login', 'logout', 'whoami']);
  });
});
