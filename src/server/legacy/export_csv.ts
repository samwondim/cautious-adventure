import { z } from 'zod';
import { requireStaff } from '../auth/guard';
import { jsonError } from '../auth/http';
import { DomainError } from '../domain/errors';
import { exportOrdersCsv } from '../domain/csv';
import { parseQuery, refusal } from './support';
import type { LegacyEndpoint } from './types';

const query = z.object({ start: z.string(), end: z.string() });

export const export_csv: LegacyEndpoint = {
  async GET(call) {
    const auth = await requireStaff(call, ['admin', 'cashier']);
    if (!auth.ok) return auth.response;
    const parsed = parseQuery(call, query);
    if (!parsed.ok) return jsonError('bad_dates');
    try {
      const file = await exportOrdersCsv(call.app, parsed.data.start, parsed.data.end);
      return new Response(file.body, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${file.fileName}"`,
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
