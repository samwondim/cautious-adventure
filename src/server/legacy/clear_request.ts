import { z } from 'zod';
import { json, jsonError, readJson } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { clearRequest } from '../domain/requests';
import type { LegacyEndpoint } from './types';

const body = z.object({ id: z.coerce.number().int().positive() });

/** Idempotent: clearing a request that is already cleared, or gone, still answers `{ok:true}`. */
export const clear_request: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    const parsed = body.safeParse(await readJson(call.req));
    if (!parsed.success) return jsonError('invalid_request');
    await clearRequest(call.app, parsed.data.id);
    return json({ ok: true });
  },
};
