import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listOpenRequests } from '../domain/requests';
import type { LegacyEndpoint } from './types';

/** Open to waitresses too: the legacy page polls it for every role and shows the request pills to all. */
export const get_requests: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, requests: await listOpenRequests(call.app) });
  },
};
