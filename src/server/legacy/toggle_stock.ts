import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { toggleStock } from '../domain/menu-writes';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.object({ id: z.coerce.number().int().positive() });

export const toggle_stock: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(() => toggleStock(call.app, parsed.data.id));
  },
};
