import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { jsonError } from '../auth/http';
import { setKitchenReady, type KdsReadyInput } from '../domain/kds-writes';
import { flag } from './flag';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const id = z.coerce.number().int().positive();

/** One item `{order_item_id, ready}`, or the batch recall of a whole order `{order_id, ready:false}` (A16). */
const body = z.union([z.object({ order_item_id: id, ready: flag }), z.object({ order_id: id, ready: flag })]);

export const kds_ready: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'kitchen']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    const b = parsed.data;
    let input: KdsReadyInput;
    if ('order_item_id' in b) input = { orderItemId: b.order_item_id, ready: b.ready };
    else if (!b.ready) input = { orderId: b.order_id, ready: false };
    else return jsonError('invalid_request'); // the batch form only recalls
    return respond(() => setKitchenReady(call.app, auth.staff, input));
  },
};
