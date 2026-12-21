import { z } from 'zod';
import { jsonError } from '../auth/http';
import { openMenuImage } from '../domain/menu-writes';
import type { LegacyEndpoint } from './types';

const query = z.object({ id: z.coerce.number().int().positive() });

/**
 * Public on purpose: the public menu page shows these photos to guests who are
 * not logged in. The file is found through the database row, never through the
 * request. The `v` parameter is the file name, which changes with every new
 * photo, so a browser may keep the response for a year.
 */
export const menu_image: LegacyEndpoint = {
  async GET(call) {
    const parsed = query.safeParse({ id: new URL(call.req.url).searchParams.get('id') });
    if (!parsed.success) return jsonError('not_found');
    const image = await openMenuImage(call.app, parsed.data.id);
    if (!image.ok) return jsonError(image.error);
    return new Response(image.body, {
      headers: {
        'Content-Type': image.contentType,
        'Content-Length': String(image.size),
        'Cache-Control': 'public, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
};
