/**
 * Login and logout logic (PORT_PLAN.md section 6). The route handlers in
 * `src/server/legacy` only parse the request and shape the response.
 */
import { eq, or, sql } from 'drizzle-orm';
import { loginLog, sessions, staff, type StaffRole } from '../../db/schema';
import type { AppContext } from '../context';
import { beginAttempt, clearAttempts, ipAttemptKey, releaseAttempts, userAttemptKey, type AttemptKey } from './lockout';
import { getDummyHash, verifyPin } from './pin';
import { createSession, deleteSession, hashToken, isSessionToken, type NewSessionMeta } from './sessions';

export type LoginResult =
  | { ok: true; role: StaffRole; name: string; token: string }
  | { ok: false; error: 'invalid_login' }
  | { ok: false; error: 'too_many_attempts'; retryAfterSeconds: number };

async function writeLog(
  app: AppContext,
  entry: { event: 'login' | 'logout' | 'failed'; staffId: number | null; username: string; note?: string },
  meta: NewSessionMeta,
): Promise<void> {
  // The PIN is never passed in here, so it cannot be stored.
  await app.db
    .insert(loginLog)
    .values({
      at: app.now().toISOString(),
      event: entry.event,
      staffId: entry.staffId,
      username: entry.username.slice(0, 100),
      device: meta.userAgent,
      ip: meta.ip,
      note: entry.note ?? null,
    });
}

async function findStaffByName(app: AppContext, username: string) {
  const rows = await app.db
    .select()
    .from(staff)
    .where(or(eq(staff.name, username), sql`lower(${staff.name}) = ${username.toLowerCase()}`))
    .orderBy(staff.id);
  return rows.find((r) => r.name === username) ?? rows[0];
}

export async function loginStaff(
  app: AppContext,
  input: { username: string; pin: string },
  meta: NewSessionMeta,
): Promise<LoginResult> {
  const username = input.username.trim();
  const keys: AttemptKey[] = [userAttemptKey(username)];
  if (meta.ip) keys.push(ipAttemptKey(meta.ip));

  const gate = await beginAttempt(app.db, keys, app.now());
  if (gate.locked) {
    await writeLog(app, { event: 'failed', staffId: null, username, note: 'locked' }, meta);
    return { ok: false, error: 'too_many_attempts', retryAfterSeconds: gate.retryAfterSeconds };
  }

  // Always run exactly one bcrypt comparison, against a dummy hash when there
  // is no usable account, so unknown user, wrong PIN and inactive account take
  // the same time.
  const member = await findStaffByName(app, username);
  const pinMatches = await verifyPin(input.pin, member?.pinHash ?? (await getDummyHash()));

  if (!member || member.pinHash === null || !member.active || member.deletedAt !== null || !pinMatches) {
    const note = !member ? 'unknown_user' : member.pinHash === null || !member.active || member.deletedAt !== null ? 'inactive' : 'wrong_pin';
    await writeLog(app, { event: 'failed', staffId: member?.id ?? null, username, note }, meta);
    return { ok: false, error: 'invalid_login' };
  }

  await releaseAttempts(app.db, gate.attemptIds);
  await clearAttempts(app.db, userAttemptKey(username).key);
  const token = await createSession(app, { id: member.id, name: member.name, role: member.role }, meta);
  const stamp = app.now().toISOString();
  await app.db.update(staff).set({ lastLoginAt: stamp, lastActiveAt: stamp }).where(eq(staff.id, member.id));
  await writeLog(app, { event: 'login', staffId: member.id, username: member.name }, meta);
  return { ok: true, role: member.role, name: member.name, token };
}

/** End a session and log it. Safe to call with a stale or unknown session. */
export async function logoutSession(app: AppContext, sessionId: string, meta: NewSessionMeta): Promise<void> {
  const row = (await app.db
    .select({ id: staff.id, name: staff.name })
    .from(sessions)
    .innerJoin(staff, eq(staff.id, sessions.staffId))
    .where(eq(sessions.id, sessionId)))[0];
  await deleteSession(app.db, sessionId);
  if (row) await writeLog(app, { event: 'logout', staffId: row.id, username: row.name }, meta);
}

export type SignIn =
  | { ok: true; role: StaffRole; name: string; token: string }
  | { ok: false; error: 'invalid_login' }
  | { ok: false; error: 'too_many_attempts'; retryAfterSeconds: number };

/**
 * The one sign-in used by the legacy `login` endpoint and by the `/login` page: lockout, PIN check, log line and
 * the new session. A fresh login replaces whatever session the browser still held (`previousToken`).
 */
export async function signIn(
  app: AppContext,
  input: { username: string; pin: string },
  meta: NewSessionMeta,
  previousToken: string | null,
): Promise<SignIn> {
  const result = await loginStaff(app, input, meta);
  if (result.ok && isSessionToken(previousToken)) await deleteSession(app.db, hashToken(previousToken));
  return result;
}
