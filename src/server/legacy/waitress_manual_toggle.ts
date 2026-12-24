import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { setWaitressManualOrder } from '../domain/settings-writes';
import { flag } from './flag';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.object({ enabled: flag });

export const waitress_manual_toggle: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(async () => {
      await setWaitressManualOrder(call.app.db, parsed.data.enabled);
      return { enabled: parsed.data.enabled };
    });
  },
};
