import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { rejectOrder } from '../domain/order-writes';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.object({
  order_id: z.coerce.number().int().positive(),
  admin_pin: z.union([z.string(), z.number()]).nullish(),
});

export const delete_order: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    const pin = parsed.data.admin_pin === null || parsed.data.admin_pin === undefined ? '' : String(parsed.data.admin_pin).trim();
    return respond(() => rejectOrder(call.app, auth.staff, { orderId: parsed.data.order_id, adminPin: pin || undefined }));
  },
};
