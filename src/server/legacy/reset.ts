import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { masterReset } from '../domain/reset';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.object({ pin: z.union([z.string(), z.number()]).nullish() });

export const reset: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    const pin = parsed.data.pin === null || parsed.data.pin === undefined ? '' : String(parsed.data.pin);
    // The legacy page reads only `ok`; the counts and the snapshot name are for the admin's own records.
    return respond(() => masterReset(call.app, auth.staff, { pin }));
  },
};
