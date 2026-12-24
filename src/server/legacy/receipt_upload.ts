import { requireStaff } from '../auth/guard';
import { json, jsonError } from '../auth/http';
import { MAX_IMAGE_BYTES } from '../domain/images';
import { uploadReceipt } from '../domain/receipt-writes';
import { DomainError } from '../domain/errors';
import { field, parseForm, refusal } from './support';
import type { LegacyEndpoint } from './types';

// The part of the request that is not the photo (field names, boundaries) is small.
const FORM_OVERHEAD_BYTES = 64 * 1024;

export const receipt_upload: LegacyEndpoint = {
  async POST(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    const form = await parseForm(call, MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES);
    if (!form.ok) return form.response;

    const orderId = Number(field(form.data, 'order_id'));
    const method = field(form.data, 'method').trim();
    if (!Number.isInteger(orderId) || orderId < 1 || !method) return jsonError('invalid_request');
    try {
      const receipt = await uploadReceipt(call.app, auth.staff, { orderId, method, image: form.data.get('image') });
      return json({ ok: true, receipt });
    } catch (err) {
      if (err instanceof DomainError) return refusal(err);
      throw err;
    }
  },
};
