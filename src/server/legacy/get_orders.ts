import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listPendingOrders } from '../domain/orders';
import type { LegacyEndpoint } from './types';

export const get_orders: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, ...await listPendingOrders(call.app, auth.staff) });
  },
};
