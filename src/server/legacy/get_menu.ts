import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { listMenu } from '../domain/menu';
import type { LegacyEndpoint } from './types';

export const get_menu: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, items: await listMenu(call.app.db) });
  },
};
