/**
 * "Call waiter" and "Ask for the bill" from a guest's phone (PORT_PLAN.md 18.7, decision 3). A request is a row in
 * `requests`, which the cashier screen already shows as a pill. Abuse limits:
 *  - at most one open request per table and type (a repeat answers `request_already_open`);
 *  - a 60 second cooldown per table (`request_cooldown`);
 *  - a per-address limit through the same attempt counter the logins use (`too_many_requests`), when the address is known.
 */
import { writeTransaction } from '../../db/client';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { requests } from '../../db/schema';
import { beginAttempt } from '../auth/lockout';
import type { AppContext } from '../context';
import { DomainError } from './errors';

export const GUEST_REQUEST_TYPES = { waiter: 'Call Waiter', bill: 'The Bill' } as const;
export type GuestRequestKind = keyof typeof GUEST_REQUEST_TYPES;

export const GUEST_COOLDOWN_SECONDS = 60;
/** Requests one address may make in the lockout window (15 minutes), across all tables. */
export const GUEST_IP_LIMIT = 10;

export async function createGuestRequest(app: AppContext, input: { table: string; kind: GuestRequestKind; ip: string | null }): Promise<{ id: number }> {
  const type = GUEST_REQUEST_TYPES[input.kind];
  const now = app.now();

  if (input.ip) {
    const gate = await beginAttempt(app.db, [{ key: `guest:${input.ip}`, limit: GUEST_IP_LIMIT }], now);
    if (gate.locked) throw new DomainError('too_many_requests', { retry_after_seconds: gate.retryAfterSeconds });
  }

  return await writeTransaction(app.db, async (tx) => {
    const open = (await tx
      .select({ id: requests.id })
      .from(requests)
      .where(and(eq(requests.tableNo, input.table), eq(requests.type, type), isNull(requests.clearedAt))))[0];
    if (open) throw new DomainError('request_already_open');

    const last = (await tx.select({ at: requests.createdAt }).from(requests).where(eq(requests.tableNo, input.table)).orderBy(desc(requests.createdAt), desc(requests.id)).limit(1))[0];
    if (last) {
      const wait = GUEST_COOLDOWN_SECONDS - Math.floor((now.getTime() - Date.parse(last.at)) / 1000);
      if (wait > 0) throw new DomainError('request_cooldown', { retry_after_seconds: wait });
    }
    return (await tx.insert(requests).values({ type, tableNo: input.table, createdAt: now.toISOString() }).returning({ id: requests.id }))[0]!;
  });
}

