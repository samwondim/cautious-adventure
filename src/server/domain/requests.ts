import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppContext } from '../context';
import type { Executor } from './tx';
import { requests, staff } from '../../db/schema';

export async function listOpenRequests(app: AppContext): Promise<{ id: number; type: string; table_no: string }[]> {
  return (await app.db
    .select({ id: requests.id, type: requests.type, tableNo: requests.tableNo })
    .from(requests)
    .where(isNull(requests.clearedAt))
    .orderBy(asc(requests.id)))
    .map((r) => ({ id: r.id, type: r.type, table_no: r.tableNo }));
}

/** Mark a request cleared. Clearing a cleared or unknown request changes nothing. */
export async function clearRequest(app: AppContext, id: number): Promise<void> {
  await app.db
    .update(requests)
    .set({ clearedAt: app.now().toISOString() })
    .where(and(eq(requests.id, id), isNull(requests.clearedAt)));
}

/** Active, not-deleted waitresses, for the "which waitress" picker. */
export async function listWaiters(app: AppContext): Promise<{ id: number; name: string }[]> {
  return await activeWaitresses(app.db);
}

export async function activeWaitresses(db: Executor): Promise<{ id: number; name: string }[]> {
  return await db
    .select({ id: staff.id, name: staff.name })
    .from(staff)
    .where(and(eq(staff.role, 'waitress'), eq(staff.active, true), isNull(staff.deletedAt)))
    .orderBy(asc(staff.name), asc(staff.id));
}
