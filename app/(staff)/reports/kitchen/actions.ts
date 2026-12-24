'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { failure, type ActionResult } from '@/lib/action-result';
import { runDomain } from '@/server/actions/run';
import { getActionStaff } from '@/server/auth/page';
import { getAppContext } from '@/server/context';
import { removeKdsLogLine } from '@/server/domain/kds-writes';

const logId = z.number().int().positive();

/** Kitchen report "quick remove" (admin only): delete one kitchen-log line, the same domain call as `kds_quick_remove`. */
export async function removeKitchenLine(id: number): Promise<ActionResult> {
  const access = await getActionStaff(['admin']);
  if (!access.ok) return access.result;
  const parsed = logId.safeParse(id);
  if (!parsed.success) return failure('invalid_request');
  const result = await runDomain(async () => {
    await removeKdsLogLine(await getAppContext(), parsed.data);
    return {};
  });
  if (result.ok) revalidatePath('/reports/kitchen');
  return result;
}
