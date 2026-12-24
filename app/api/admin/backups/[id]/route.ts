import { z } from 'zod';
import { requireStaff } from '@/server/auth/guard';
import { jsonError } from '@/server/auth/http';
import { getAppContext } from '@/server/context';
import { openBackupFile } from '@/server/domain/backup-files';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const params = z.object({ id: z.coerce.number().int().positive() });

/**
 * Download one stored backup file (admin only). The request names a row of the `backups` table by id; the file name
 * and path come from that row, never from the request.
 */
export async function GET(req: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
  const app = await getAppContext();
  const auth = await requireStaff({ app, req, endpoint: 'backup_file' }, ['admin']);
  if (!auth.ok) return auth.response;
  const parsed = params.safeParse(await context.params);
  if (!parsed.success) return jsonError('not_found');
  const file = await openBackupFile(app, parsed.data.id);
  if (!file.ok) return jsonError('not_found');
  return new Response(file.body, {
    headers: {
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename="${file.fileName}"`,
      'Content-Length': String(file.size),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
