import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listCompletedToday } from '../domain/orders';
import type { LegacyEndpoint } from './types';

export const get_completed: LegacyEndpoint = {
  GET(call) {
    const auth = requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, orders: listCompletedToday(call.app, auth.staff) });
  },
};
