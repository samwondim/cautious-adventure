import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { completeOrder } from '../domain/order-writes';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const num = z.union([z.number(), z.string()]).transform((v) => (typeof v === 'string' ? (v.trim() === '' ? 0 : Number(v)) : v));

const body = z.object({
  order_id: z.coerce.number().int().positive(),
  payment_methods: z.array(z.string()),
  payment_amounts: z.array(num),
  tip: num.nullish(),
  tip_note: z.union([z.string(), z.number()]).nullish(),
  tip_waiter: z.string().nullish(),
});

export const complete_order: LegacyEndpoint = {
  async POST(call) {
    // A waitress reaches the domain rule so she gets the legacy `waitress_cannot_complete`.
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    return respond(() =>
      completeOrder(call.app, auth.staff, {
        orderId: b.order_id,
        methods: b.payment_methods,
        amounts: b.payment_amounts,
        tip: b.tip ?? 0,
        tipNote: String(b.tip_note ?? '').slice(0, 200),
        tipWaiter: (b.tip_waiter ?? '').slice(0, 100),
      }),
    );
  },
};
