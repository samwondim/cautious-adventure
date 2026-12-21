import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listPendingOrders } from '../domain/orders';
import type { LegacyEndpoint } from './types';

export const get_orders: LegacyEndpoint = {
  GET(call) {
    const auth = requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, ...listPendingOrders(call.app, auth.staff) });
  },
};
