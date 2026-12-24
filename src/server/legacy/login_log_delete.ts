import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { deleteLoginLog } from '../domain/staff-admin';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.union([
  z.object({ ids: z.array(z.coerce.number().int().positive()).min(1).max(5000) }),
  z.object({ all: z.literal(true), view: z.enum(['all', 'login', 'failed']).default('all') }),
]);

export const login_log_delete: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(async () => ({ deleted: await deleteLoginLog(call.app, parsed.data) }));
  },
};
