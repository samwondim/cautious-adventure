import { and, asc, eq, isNull } from 'drizzle-orm';
import type { AppContext } from '../context';
import type { Executor } from './tx';
import { requests, staff } from '../../db/schema';

export function listOpenRequests(app: AppContext): { id: number; type: string; table_no: string }[] {
  return app.db
    .select({ id: requests.id, type: requests.type, tableNo: requests.tableNo })
    .from(requests)
    .where(isNull(requests.clearedAt))
    .orderBy(asc(requests.id))
    .all()
    .map((r) => ({ id: r.id, type: r.type, table_no: r.tableNo }));
}

/** Mark a request cleared. Clearing a cleared or unknown request changes nothing. */
export function clearRequest(app: AppContext, id: number): void {
  app.db
    .update(requests)
    .set({ clearedAt: app.now().toISOString() })
    .where(and(eq(requests.id, id), isNull(requests.clearedAt)))
    .run();
}

/** Active, not-deleted waitresses, for the "which waitress" picker. */
export function listWaiters(app: AppContext): { id: number; name: string }[] {
  return activeWaitresses(app.db);
}

export function activeWaitresses(db: Executor): { id: number; name: string }[] {
  return db
    .select({ id: staff.id, name: staff.name })
    .from(staff)
    .where(and(eq(staff.role, 'waitress'), eq(staff.active, true), isNull(staff.deletedAt)))
    .orderBy(asc(staff.name), asc(staff.id))
    .all();
}
