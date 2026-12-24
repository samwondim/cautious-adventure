import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { addItemsToOrder, reduceItemQuantity, removeOrderItem } from '../domain/order-writes';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const id = z.coerce.number().int().positive();

const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add_items'), order_id: id, items: z.array(z.unknown()) }),
  z.object({ action: z.literal('remove_item'), order_item_id: id }),
  z.object({ action: z.literal('update_qty'), order_item_id: id, quantity: z.coerce.number() }),
]);

export const update_order: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    const input = parsed.data;
    return respond(() => {
      switch (input.action) {
        case 'add_items':
          return addItemsToOrder(call.app, auth.staff, { orderId: input.order_id, items: input.items });
        case 'remove_item':
          return removeOrderItem(call.app, auth.staff, { orderItemId: input.order_item_id });
        case 'update_qty':
          return reduceItemQuantity(call.app, auth.staff, { orderItemId: input.order_item_id, quantity: input.quantity });
      }
    });
  },
};
