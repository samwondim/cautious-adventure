/**
 * Failed-attempt lockout (PORT_PLAN.md section 6.2), shared by login and by the
 * admin-PIN checks on `delete_order` and `reset`.
 *
 * An attempt is recorded BEFORE the PIN is checked and released if it was right.
 * That way concurrent guesses cannot all slip through the check before the first
 * failure is written. When the number of recorded attempts for a key reaches
 * its limit inside the window, the key is locked until the window has passed
 * since the latest attempt. Attempts made while locked are not recorded.
 */
import { writeTransaction } from '../../db/client';
import { and, eq, gt, inArray, lt, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { loginAttempts } from '../../db/schema';

export const LOCKOUT_WINDOW_SECONDS = 15 * 60;
export const USER_ATTEMPT_LIMIT = 5;
export const IP_ATTEMPT_LIMIT = 20;

export interface AttemptKey {
  key: string;
  limit: number;
}

/** `user:<normalised name>`: case-insensitive so `Abel` and `abel` share a counter. */
export function userAttemptKey(username: string): AttemptKey {
  return { key: `user:${username.trim().toLowerCase().slice(0, 100)}`, limit: USER_ATTEMPT_LIMIT };
}

export function ipAttemptKey(ip: string): AttemptKey {
  return { key: `ip:${ip.slice(0, 64)}`, limit: IP_ATTEMPT_LIMIT };
}

export type AttemptGate = { locked: true; retryAfterSeconds: number } | { locked: false; attemptIds: number[] };

export function beginAttempt(db: Db, keys: AttemptKey[], now: Date): Promise<AttemptGate> {
  const nowMs = now.getTime();
  const windowStart = new Date(nowMs - LOCKOUT_WINDOW_SECONDS * 1000).toISOString();
  // A write transaction: no other attempt can be counted between the check and the insert.
  return writeTransaction(db, async (tx) => {
    await tx.delete(loginAttempts).where(lt(loginAttempts.at, windowStart));
    let retryAfter = 0;
    for (const { key, limit } of keys) {
      const row = (await tx
        .select({ n: sql<number>`count(*)`, latest: sql<string | null>`max(${loginAttempts.at})` })
        .from(loginAttempts)
        .where(and(eq(loginAttempts.key, key), gt(loginAttempts.at, windowStart))))[0];
      if (row && row.n >= limit && row.latest) {
        const until = Date.parse(row.latest) + LOCKOUT_WINDOW_SECONDS * 1000;
        retryAfter = Math.max(retryAfter, Math.ceil((until - nowMs) / 1000));
      }
    }
    if (retryAfter > 0) return { locked: true as const, retryAfterSeconds: retryAfter };
    const at = now.toISOString();
    const attemptIds: number[] = [];
    for (const { key } of keys) {
      const [inserted] = await tx.insert(loginAttempts).values({ key, at }).returning({ id: loginAttempts.id });
      attemptIds.push(inserted!.id);
    }
    return { locked: false as const, attemptIds };
  });
}

/** The attempt was correct: it does not count against the IP (or any other key it was recorded under). */
export async function releaseAttempts(db: Db, attemptIds: number[]): Promise<void> {
  if (attemptIds.length) await db.delete(loginAttempts).where(inArray(loginAttempts.id, attemptIds));
}

/** Forget every attempt recorded under a key, for example after that user logs in successfully. */
export async function clearAttempts(db: Db, key: string): Promise<void> {
  await db.delete(loginAttempts).where(eq(loginAttempts.key, key));
}
