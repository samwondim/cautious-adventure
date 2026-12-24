import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { manageStaff } from '../domain/staff-admin';
import { flag } from './flag';
import { parseJson, respond } from './support';
import type { LegacyEndpoint } from './types';

const id = z.coerce.number().int().positive();
// A PIN or name of the wrong type is passed on as text so the domain answers with the legacy code (`pin_format`, `name_required`).
const text = z.union([z.string(), z.number()]).transform(String);

const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), name: text, pin: text, role: z.string() }),
  z.object({ action: z.literal('set_color'), id, color: z.string() }),
  z.object({ action: z.literal('set_active'), id, active: flag }),
  z.object({ action: z.literal('rename'), id, name: text }),
  z.object({ action: z.literal('reset_pin'), id, pin: text }),
  z.object({ action: z.literal('delete'), id }),
]);

export const staff_manage: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin']);
    if (!auth.ok) return auth.response;
    const parsed = await parseJson(call, body);
    if (!parsed.ok) return parsed.response;
    return respond(() => manageStaff(call.app, auth.staff, parsed.data));
  },
};
