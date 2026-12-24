/** Staff management and the login monitor (admin only). */
import { writeTransaction } from '../../db/client';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { loginLog, staff, STAFF_ROLES, type StaffRole } from '../../db/schema';
import type { AppContext } from '../context';
import { checkNewPin, hashPin } from '../auth/pin';
import { deleteSessionsForStaff, type SessionStaff } from '../auth/sessions';
import { DomainError } from './errors';
import type { Executor } from './tx';

export const STAFF_NAME_MAX = 50;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** Colours handed to new accounts, in order. When all are taken the least-used one is reused. */
export const STAFF_PALETTE = ['#e67e22', '#3498db', '#9b59b6', '#1abc9c', '#e74c3c', '#f1c40f', '#2ecc71', '#e84393', '#00cec9', '#6c5ce7', '#fd79a8', '#636e72'];

async function findLive(tx: Executor, id: number) {
  const row = (await tx.select().from(staff).where(and(eq(staff.id, id), isNull(staff.deletedAt))))[0];
  if (!row) throw new DomainError('not_found');
  return row;
}

function cleanName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  if (!name) throw new DomainError('name_required');
  if (name.length > STAFF_NAME_MAX) throw new DomainError('invalid_request');
  return name;
}

/** Names are unique ignoring case. A deleted account gives up its name when it is deleted, so it is free to reuse. */
async function assertNameFree(tx: Executor, name: string, exceptId?: number): Promise<void> {
  const clash = (await tx
    .select({ id: staff.id })
    .from(staff)
    .where(and(sql`lower(${staff.name}) = ${name.toLowerCase()}`, exceptId === undefined ? undefined : ne(staff.id, exceptId))))[0];
  if (clash) throw new DomainError('name_in_use');
}

async function nextColor(tx: Executor): Promise<string> {
  const used = await tx.select({ color: staff.color }).from(staff).where(and(eq(staff.active, true), isNull(staff.deletedAt)));
  const count = (c: string) => used.filter((u) => u.color?.toLowerCase() === c).length;
  return STAFF_PALETTE.reduce((best, c) => (count(c) < count(best) ? c : best), STAFF_PALETTE[0]!);
}

/** Refuse to leave the system without an active admin. */
async function assertNotLastAdmin(tx: Executor, target: typeof staff.$inferSelect): Promise<void> {
  if (target.role !== 'admin' || !target.active) return;
  const others = (await tx
    .select({ id: staff.id })
    .from(staff)
    .where(and(eq(staff.role, 'admin'), eq(staff.active, true), isNull(staff.deletedAt), ne(staff.id, target.id))))[0];
  if (!others) throw new DomainError('cannot_delete_admin');
}

export type StaffAction =
  | { action: 'add'; name: string; pin: string; role: string }
  | { action: 'set_color'; id: number; color: string }
  | { action: 'set_active'; id: number; active: boolean }
  | { action: 'rename'; id: number; name: string }
  | { action: 'reset_pin'; id: number; pin: string }
  | { action: 'delete'; id: number };

export async function manageStaff(app: AppContext, actor: SessionStaff, input: StaffAction): Promise<{ id?: number }> {
  const { db } = app;

  if (input.action === 'add') {
    const name = cleanName(input.name);
    if (!(STAFF_ROLES as readonly string[]).includes(input.role)) throw new DomainError('invalid_role');
    const problem = await checkNewPin(db, input.pin);
    if (problem) throw new DomainError(problem);
    const pinHash = await hashPin(input.pin);
    return writeTransaction(db, async (tx) => {
      await assertNameFree(tx, name);
      const row = (await tx
        .insert(staff)
        .values({ name, role: input.role as StaffRole, pinHash, color: await nextColor(tx), active: true, createdAt: app.now().toISOString() })
        .returning({ id: staff.id }))[0]!;
      return { id: row.id };
    });
  }

  if (input.action === 'reset_pin') {
    await findLive(db, input.id);
    const problem = await checkNewPin(db, input.pin, input.id);
    if (problem) throw new DomainError(problem);
    const pinHash = await hashPin(input.pin);
    await writeTransaction(db, async (tx) => {
      await findLive(tx, input.id);
      await tx.update(staff).set({ pinHash }).where(eq(staff.id, input.id));
    });
    return {};
  }

  await writeTransaction(db, async (tx) => {
    const target = await findLive(tx, input.id);
    switch (input.action) {
      case 'set_color': {
        if (!HEX_COLOR.test(input.color)) throw new DomainError('bad_color');
        await tx.update(staff).set({ color: input.color.toLowerCase() }).where(eq(staff.id, target.id));
        break;
      }
      case 'rename': {
        const name = cleanName(input.name);
        await assertNameFree(tx, name, target.id);
        await tx.update(staff).set({ name }).where(eq(staff.id, target.id));
        break;
      }
      case 'set_active': {
        if (input.active) {
          if (!target.pinHash) throw new DomainError('pin_required');
          await tx.update(staff).set({ active: true }).where(eq(staff.id, target.id));
        } else {
          if (target.id === actor.id) throw new DomainError('cannot_edit_self');
          await assertNotLastAdmin(tx, target);
          await tx.update(staff).set({ active: false }).where(eq(staff.id, target.id));
          await deleteSessionsForStaff(tx, target.id);
        }
        break;
      }
      case 'delete': {
        if (target.id === actor.id) throw new DomainError('cannot_edit_self');
        await assertNotLastAdmin(tx, target);
        // Soft delete. The name is released (past orders keep their own copy of it), so a new person can use it.
        await tx.update(staff)
          .set({ active: false, deletedAt: app.now().toISOString(), name: `${target.name} [deleted ${target.id}]` })
          .where(eq(staff.id, target.id));
        await deleteSessionsForStaff(tx, target.id);
        break;
      }
    }
  });
  return {};
}

export type LoginLogView = 'all' | 'login' | 'failed';

/** The rows of a login-monitor view: "Everything", "Logins & logouts" and "Failed attempts". Deleting a view deletes exactly what it shows. */
export function loginLogFilter(view: LoginLogView) {
  if (view === 'all') return undefined;
  return view === 'failed' ? eq(loginLog.event, 'failed') : inArray(loginLog.event, ['login', 'logout']);
}

export type LoginLogDelete = { ids: number[] } | { all: true; view: LoginLogView };

/** Delete login-monitor rows, by id or by view. Returns how many were removed. */
export async function deleteLoginLog(app: AppContext, input: LoginLogDelete): Promise<number> {
  if ('ids' in input) {
    if (input.ids.length === 0) return 0;
    return (await app.db.delete(loginLog).where(inArray(loginLog.id, input.ids))).count;
  }
  // The monitor's views (see `loginLogFilter`): `login` is logins and logouts, `failed` is failed attempts, `all` is every row.
  const where = loginLogFilter(input.view);
  return (await app.db.delete(loginLog).where(where)).count;
}
