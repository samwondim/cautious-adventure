/** Reads for the Staff and access page (admin only): the cards, the staff table and the login monitor. */
import { and, asc, desc, eq, gte, isNull, sql } from 'drizzle-orm';
import { loginLog, staff, type StaffRole } from '../../db/schema';
import type { AppContext } from '../context';
import { DomainError } from './errors';
import { loginLogFilter, type LoginLogView } from './staff-admin';

export const STAFF_VIEW_ROLES: readonly StaffRole[] = ['admin'];
/** The monitor shows the latest this many entries (the legacy page said "the latest 200"). */
export const LOGIN_LOG_LIMIT = 200;

interface Viewer {
  id: number;
  role: StaffRole;
}

function assertAdmin(viewer: Viewer): void {
  if (!STAFF_VIEW_ROLES.includes(viewer.role)) throw new DomainError('not_allowed');
}

export interface StaffRow {
  id: number;
  name: string;
  role: StaffRole;
  color: string | null;
  active: boolean;
  hasPin: boolean;
  lastLoginAt: string | null;
  lastActiveAt: string | null;
}

/** Accounts that are not deleted, active ones first, then by name. */
export function listStaff(app: AppContext, viewer: Viewer): StaffRow[] {
  assertAdmin(viewer);
  return app.db
    .select()
    .from(staff)
    .where(isNull(staff.deletedAt))
    .orderBy(desc(staff.active), asc(sql`lower(${staff.name})`), asc(staff.id))
    .all()
    .map((s) => ({ id: s.id, name: s.name, role: s.role, color: s.color, active: s.active, hasPin: s.pinHash !== null, lastLoginAt: s.lastLoginAt, lastActiveAt: s.lastActiveAt }));
}

export interface StaffCards {
  logins24h: number;
  failed24h: number;
  accounts: number;
  activeAccounts: number;
}

export function staffCards(app: AppContext, viewer: Viewer): StaffCards {
  assertAdmin(viewer);
  const since = new Date(app.now().getTime() - 24 * 3600_000).toISOString();
  const count = (event: 'login' | 'failed') =>
    app.db.select({ n: sql<number>`count(*)` }).from(loginLog).where(and(eq(loginLog.event, event), gte(loginLog.at, since))).get()?.n ?? 0;
  const accounts = app.db
    .select({ n: sql<number>`count(*)`, active: sql<number>`coalesce(sum(${staff.active}), 0)` })
    .from(staff)
    .where(isNull(staff.deletedAt))
    .get()!;
  return { logins24h: count('login'), failed24h: count('failed'), accounts: accounts.n, activeAccounts: accounts.active };
}

export interface LoginRow {
  id: number;
  at: string;
  event: 'login' | 'logout' | 'failed';
  username: string | null;
  device: string | null;
  ip: string | null;
  note: string | null;
}

export function listLoginLog(app: AppContext, viewer: Viewer, view: LoginLogView): { view: LoginLogView; total: number; rows: LoginRow[] } {
  assertAdmin(viewer);
  const where = loginLogFilter(view);
  const total = app.db.select({ n: sql<number>`count(*)` }).from(loginLog).where(where).get()?.n ?? 0;
  const rows = app.db.select().from(loginLog).where(where).orderBy(desc(loginLog.at), desc(loginLog.id)).limit(LOGIN_LOG_LIMIT).all();
  return { view, total, rows: rows.map((r) => ({ id: r.id, at: r.at, event: r.event, username: r.username, device: r.device, ip: r.ip, note: r.note })) };
}
