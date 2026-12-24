import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { submitReceipts } from '../domain/receipt-writes';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.object({ order_id: z.coerce.number().int().positive(), methods: z.array(z.string()) });

export const receipt_submit: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['waitress']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(() => submitReceipts(call.app, auth.staff, { orderId: parsed.data.order_id, methods: parsed.data.methods }));
  },
};
