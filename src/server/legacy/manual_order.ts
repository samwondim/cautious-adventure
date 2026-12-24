import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { placeManualOrder } from '../domain/order-writes';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.object({
  table_no: z.string().max(200),
  items: z.array(z.unknown()),
  waiter_id: z.coerce.number().int().min(0).nullish(),
});

export const manual_order: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(() => placeManualOrder(call.app, auth.staff, { tableNo: parsed.data.table_no, items: parsed.data.items, waiterId: parsed.data.waiter_id ?? 0 }));
  },
};
