import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { createSnapshot } from '../domain/backup';
import { DomainError } from '../domain/errors';
import { parseQuery, refusal } from './support';
import type { LegacyEndpoint } from './types';

/** The legacy link is `backup_download.php?action=now`. */
const query = z.object({ action: z.literal('now').optional() });

export const backup_download: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin']);
    if (!auth.ok) return auth.response;
    const parsed = parseQuery(call, query);
    if (!parsed.ok) return parsed.response;
    try {
      // The file is stored first, then streamed from disk: what is downloaded is exactly what is kept.
      const snap = await createSnapshot(call.app, 'manual');
      return new Response(Readable.toWeb(createReadStream(snap.jsonPath)) as ReadableStream<Uint8Array>, {
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${snap.jsonFile}"`,
          'Content-Length': String(snap.sizeBytes),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch (err) {
      if (err instanceof DomainError) return refusal(err);
      throw err;
    }
  },
};
