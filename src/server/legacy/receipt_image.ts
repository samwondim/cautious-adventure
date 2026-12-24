import { z } from 'zod';
import { jsonError } from '../auth/http';
import { requireStaff } from '../auth/guard';
import { openReceiptImage } from '../domain/receipt-files';
import type { LegacyEndpoint } from './types';

const query = z.object({ id: z.coerce.number().int().positive() });

export const receipt_image: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin', 'cashier', 'waitress']);
    if (!auth.ok) return auth.response;
    const parsed = query.safeParse({ id: new URL(call.req.url).searchParams.get('id') });
    if (!parsed.success) return jsonError('not_found');

    const image = await openReceiptImage(call.app, auth.staff, parsed.data.id);
    if (!image.ok) return jsonError(image.error);
    return new Response(image.body, {
      headers: {
        'Content-Type': image.contentType,
        'Content-Length': String(image.size),
        'Cache-Control': 'private',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
};
