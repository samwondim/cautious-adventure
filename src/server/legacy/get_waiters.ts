import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listWaiters } from '../domain/requests';
import type { LegacyEndpoint } from './types';

export const get_waiters: LegacyEndpoint = {
  GET(call) {
    const auth = requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, waiters: listWaiters(call.app) });
  },
};
