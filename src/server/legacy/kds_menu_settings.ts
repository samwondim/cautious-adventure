import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { setKdsSettings } from '../domain/menu-writes';
import { flag } from './flag';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

/** Two shapes in one endpoint: `{id, color}` or `{id, enabled}`. */
const body = z
  .object({ id: z.coerce.number().int().positive(), color: z.string().optional(), enabled: flag.optional() })
  .refine((b) => b.color !== undefined || b.enabled !== undefined);

export const kds_menu_settings: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(() => setKdsSettings(call.app, parsed.data.id, { color: parsed.data.color, enabled: parsed.data.enabled }));
  },
};
