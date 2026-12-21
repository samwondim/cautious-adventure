import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listMenu } from '../domain/menu';
import type { LegacyEndpoint } from './types';

export const get_menu: LegacyEndpoint = {
  GET(call) {
    const auth = requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, items: listMenu(call.app.db) });
  },
};
