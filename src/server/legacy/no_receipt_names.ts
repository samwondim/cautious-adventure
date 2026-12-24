import { z } from 'zod';
import { json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { readNoReceiptNames, saveNoReceiptNames } from '../domain/settings-writes';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const body = z.object({ names: z.string() });

export const no_receipt_names: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    return json({ ok: true, names: await readNoReceiptNames(call.app.db) });
  },
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(async () => ({ names: await saveNoReceiptNames(call.app.db, parsed.data.names) }));
  },
};
