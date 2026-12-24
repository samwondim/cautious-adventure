import { jsonError, json } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { DomainError } from '../domain/errors';
import { MAX_IMAGE_BYTES } from '../domain/images';
import { saveMenuItem } from '../domain/menu-writes';
import { field, parseForm, refusal } from './support';
import type { LegacyEndpoint } from './types';

const FORM_OVERHEAD_BYTES = 64 * 1024;

export const save_menu_item: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    const form = await parseForm(call, MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES);
    if (!form.ok) return form.response;

    const rawId = field(form.data, 'id').trim();
    const id = rawId === '' ? null : Number(rawId);
    if (id !== null && (!Number.isInteger(id) || id < 1)) return jsonError('invalid_request');
    const priceText = field(form.data, 'price').trim();
    try {
      const saved = await saveMenuItem(call.app, {
        id,
        name: field(form.data, 'name'),
        price: priceText === '' ? null : priceText,
        category: field(form.data, 'category'),
        description: field(form.data, 'description'),
        showPublic: ['1', 'true', 'on'].includes(field(form.data, 'show_public')),
        image: form.data.get('image'),
      });
      return json({ ok: true, ...saved });
    } catch (err) {
      if (err instanceof DomainError) return refusal(err);
      throw err;
    }
  },
};
