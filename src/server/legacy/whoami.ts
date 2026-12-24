import { json } from '../auth/http';
import { ALL_ROLES, requireStaff } from '../auth/guard';
import type { LegacyEndpoint } from './types';

/**
 * Who is signed in. The cashier and kitchen screens call it when they load, so a session started anywhere (the
 * `/login` page, the other screen) opens them without a second sign-in. Same shape as a successful `login`.
 */
export const whoami: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ALL_ROLES);
    if (!auth.ok) return auth.response;
    return json({ ok: true, role: auth.staff.role, name: auth.staff.name });
  },
};
