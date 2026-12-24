import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listWaiters } from '../domain/requests';
import type { LegacyEndpoint } from './types';

export const get_waiters: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, waiters: await listWaiters(call.app) });
  },
};
