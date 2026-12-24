'use server';

import { cookies, headers } from 'next/headers';
import { z } from 'zod';
import { failure, type ActionResult } from '@/lib/action-result';
import { runDomain } from '@/server/actions/run';
import { clientIpFromHeaders } from '@/server/auth/http';
import { getAppContext } from '@/server/context';
import { createGuestRequest } from '@/server/domain/guest-requests';
import { TABLE_COOKIE, readTableCookie } from '@/server/domain/table-session';

const kind = z.enum(['waiter', 'bill']);

const SENT: Record<'waiter' | 'bill', string> = {
  waiter: 'We told the staff. A waiter is on the way.',
  bill: 'We told the staff. The bill is on the way.',
};

/**
 * "Call waiter" and "Ask for the bill". The table comes only from the signed cookie, never from the request, so a
 * guest cannot name a table they are not at. Open to anyone with a valid table cookie; no staff session is involved.
 */
export async function sendGuestRequest(input: { kind: 'waiter' | 'bill' }): Promise<ActionResult<{ message: string }>> {
  const parsed = z.object({ kind }).safeParse(input);
  if (!parsed.success) return failure('invalid_request');
  const app = await getAppContext();
  const table = await readTableCookie(app.db, (await cookies()).get(TABLE_COOKIE)?.value, app.now());
  if (!table) return failure('no_table');
  const ip = clientIpFromHeaders(app, await headers());
  return runDomain(async () => {
    await createGuestRequest(app, { table: table.table, kind: parsed.data.kind, ip });
    return { message: SENT[parsed.data.kind] };
  });
}
