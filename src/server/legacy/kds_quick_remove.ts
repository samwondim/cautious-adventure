import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { removeKdsLogLine } from '../domain/kds-writes';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.object({ log_id: z.coerce.number().int().positive() });

export const kds_quick_remove: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(() => removeKdsLogLine(call.app, parsed.data.log_id));
  },
};
