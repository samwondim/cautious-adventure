'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { failure, type ActionResult } from '@/lib/action-result';
import { runDomain } from '@/server/actions/run';
import { getActionStaff } from '@/server/auth/page';
import { getAppContext } from '@/server/context';
import { DomainError } from '@/server/domain/errors';
import { parseTableList, saveQrTables } from '@/server/domain/qr-tables';
import { rotateScanKey } from '@/server/domain/table-session';

/**
 * Make a new scan key (or the first one). Every printed QR code and every table cookie handed out before it stops
 * working at once, so the sheet has to be printed again. Admin only.
 */
export async function rotateQrKey(): Promise<ActionResult> {
  const access = await getActionStaff(['admin']);
  if (!access.ok) return access.result;
  const result = await runDomain(async () => {
    await rotateScanKey((await getAppContext()).db);
    return {};
  });
  if (result.ok) revalidatePath('/admin/qr');
  return result;
}

/** Save the list of tables that get a QR code: labels separated by commas or line breaks. Admin only. */
export async function saveQrTableList(input: { text: string }): Promise<ActionResult<{ count: number }>> {
  const access = await getActionStaff(['admin']);
  if (!access.ok) return access.result;
  const parsed = z.object({ text: z.string().max(5000) }).safeParse(input);
  if (!parsed.success) return failure('invalid_request');
  const list = parseTableList(parsed.data.text);
  if (!list.ok) return failure('invalid_table');
  const result = await runDomain(async () => {
    if (!list.ok) throw new DomainError('invalid_table');
    await saveQrTables((await getAppContext()).db, list.labels);
    return { count: list.labels.length };
  });
  if (result.ok) revalidatePath('/admin/qr');
  return result;
}
