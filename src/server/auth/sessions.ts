/**
 * Server-side sessions (PORT_PLAN.md section 6.1).
 *
 * The cookie holds a random 32-byte token; the database holds only its SHA-256.
 * The idle timeout comes from the `session_limit_seconds` setting. Kitchen
 * screens stay up all shift, so that role gets 12 hours.
 */
import { createHash, randomBytes } from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { sessions, settings, staff, type StaffRole } from '../../db/schema';
import type { AppContext } from '../context';
import type { Executor } from '../domain/tx';

export const SESSION_COOKIE = 'origin_session';
export const DEFAULT_IDLE_SECONDS = 300;
export const KITCHEN_IDLE_SECONDS = 12 * 60 * 60;
/** A session's `last_seen_at` is written at most this often (PORT_PLAN.md section 14.4). */
export const ACTIVITY_WRITE_INTERVAL_MS = 30_000;

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface SessionStaff {
  id: number;
  name: string;
  role: StaffRole;
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Idle timeout in seconds for a role, read from settings on every call so an admin change applies at once. */
export async function idleTimeoutSeconds(db: Db, role: StaffRole): Promise<number> {
  if (role === 'kitchen') return KITCHEN_IDLE_SECONDS;
  const row = (await db.select({ v: settings.value }).from(settings).where(eq(settings.key, 'session_limit_seconds')))[0];
  const n = Number(row?.v);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_IDLE_SECONDS;
}

// ---- cookies -------------------------------------------------------------

/** A cookie value is only looked up when it has the shape of a token we issued. */
export function isSessionToken(value: string | null | undefined): value is string {
  return typeof value === 'string' && TOKEN_PATTERN.test(value);
}

export function readSessionToken(req: Request): string | null {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const sep = part.indexOf('=');
    if (sep === -1) continue;
    if (part.slice(0, sep).trim() !== SESSION_COOKIE) continue;
    const value = part.slice(sep + 1).trim();
    return TOKEN_PATTERN.test(value) ? value : null;
  }
  return null;
}

export function sessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

export function clearedSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}`;
}

// ---- lifecycle -----------------------------------------------------------

export interface NewSessionMeta {
  ip: string | null;
  userAgent: string | null;
}

export async function createSession(app: AppContext, member: SessionStaff, meta: NewSessionMeta): Promise<string> {
  const token = newToken();
  const now = app.now();
  const idle = await idleTimeoutSeconds(app.db, member.role);
  await app.db
    .insert(sessions)
    .values({
      id: hashToken(token),
      staffId: member.id,
      createdAt: now.toISOString(),
      lastSeenAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + idle * 1000).toISOString(),
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
  // Housekeeping: drop sessions that have been dead for over a day.
  await app.db.delete(sessions).where(lt(sessions.expiresAt, new Date(now.getTime() - 86_400_000).toISOString()));
  return token;
}

export interface Authenticated {
  staff: SessionStaff;
  sessionId: string;
}

export interface AuthenticateOptions {
  /**
   * False checks the session without counting it as activity: the live stream's heartbeat (PORT_PLAN.md 22.6) must
   * not keep a screen signed in, or a phone that left the Wi-Fi without closing its connection would stay signed in
   * until the server's TCP gave up. An expired session is still removed. Default true.
   */
  refresh?: boolean;
}

/**
 * Resolve the request's session. Returns null for no cookie, an unknown token,
 * an expired session, or an inactive or deleted account (their session is removed).
 *
 * A cashier screen polls several endpoints every few seconds, so refreshing
 * `sessions.last_seen_at` and `staff.last_active_at` on every call would mean
 * about two writes a second per screen. They are refreshed only when the stored
 * time is at least 30 seconds old (or a tenth of the idle limit, if that is
 * shorter). The idle check compares against the stored time, so a session can
 * lapse up to that interval earlier than the exact idle limit, never later.
 */
export async function authenticate(app: AppContext, req: Request): Promise<Authenticated | null> {
  return await authenticateToken(app, readSessionToken(req));
}

/** The same check for a token read some other way, for example from `cookies()` in a page or a Server Action. */
export async function authenticateToken(app: AppContext, token: string | null | undefined, { refresh = true }: AuthenticateOptions = {}): Promise<Authenticated | null> {
  if (!isSessionToken(token)) return null;
  const id = hashToken(token);
  const { db } = app;
  const row = (await db
    .select({
      lastSeenAt: sessions.lastSeenAt,
      staffId: staff.id,
      name: staff.name,
      role: staff.role,
      active: staff.active,
      deletedAt: staff.deletedAt,
    })
    .from(sessions)
    .innerJoin(staff, eq(staff.id, sessions.staffId))
    .where(eq(sessions.id, id)))[0];
  if (!row) return null;

  const now = app.now();
  const idleMs = await idleTimeoutSeconds(db, row.role) * 1000;
  const expired = now.getTime() - Date.parse(row.lastSeenAt) > idleMs;
  if (expired || !row.active || row.deletedAt !== null) {
    await db.delete(sessions).where(eq(sessions.id, id));
    return null;
  }

  const sinceWrite = now.getTime() - Date.parse(row.lastSeenAt);
  if (refresh && (sinceWrite < 0 || sinceWrite >= Math.min(ACTIVITY_WRITE_INTERVAL_MS, idleMs / 10))) {
    const stamp = now.toISOString();
    // The staff row first, then the session: `staff_manage` locks them in that order, so the two cannot deadlock.
    await db.transaction(async (tx) => {
      await tx.update(staff).set({ lastActiveAt: stamp }).where(eq(staff.id, row.staffId));
      await tx
        .update(sessions)
        .set({ lastSeenAt: stamp, expiresAt: new Date(now.getTime() + idleMs).toISOString() })
        .where(eq(sessions.id, id));
    });
  }
  return { staff: { id: row.staffId, name: row.name, role: row.role }, sessionId: id };
}

export async function deleteSession(db: Db, sessionId: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

/**
 * Log a staff member out everywhere. `staff_manage` (phase 4) must call this
 * when it deactivates or deletes an account.
 */
export async function deleteSessionsForStaff(db: Executor, staffId: number): Promise<number> {
  return (await db.delete(sessions).where(eq(sessions.staffId, staffId))).count;
}
