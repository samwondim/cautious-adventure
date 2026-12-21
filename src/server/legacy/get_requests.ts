import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listOpenRequests } from '../domain/requests';
import type { LegacyEndpoint } from './types';

export const get_requests: LegacyEndpoint = {
  GET(call) {
    const auth = requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, requests: listOpenRequests(call.app) });
  },
};
