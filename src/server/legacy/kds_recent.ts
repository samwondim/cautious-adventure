import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listRecentlyReady } from '../domain/kds';
import type { LegacyEndpoint } from './types';

export const kds_recent: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'kitchen']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, orders: await listRecentlyReady(call.app) });
  },
};
