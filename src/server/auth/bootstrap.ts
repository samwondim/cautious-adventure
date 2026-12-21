/**
 * Creates the first admin account (PORT_PLAN.md section 5.3). The CLI in
 * `scripts/bootstrap-admin.ts` reads the PIN from stdin and calls this.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { staff } from '../../db/schema';
import { checkNewPin, hashPin } from './pin';

export type BootstrapErrorCode = 'name_required' | 'name_in_use' | 'pin_format' | 'pin_in_use' | 'admin_exists';

export class BootstrapError extends Error {
  constructor(readonly code: BootstrapErrorCode) {
    super(
      {
        name_required: 'A name is required (1 to 100 characters).',
        name_in_use: 'A staff account with this name already exists.',
        pin_format: 'The PIN must be 4 to 6 digits.',
        pin_in_use: 'Another active account already uses this PIN.',
        admin_exists: 'An active admin already exists. Use --force to create another.',
      }[code],
    );
  }
}

type Reader = Pick<Db, 'select'>;

function nameTaken(db: Reader, name: string): boolean {
  // The unique index is case-sensitive, but two staff who differ only by case would be a trap at login.
  return db.select({ id: staff.id }).from(staff).where(sql`lower(${staff.name}) = ${name.toLowerCase()}`).get() !== undefined;
}

function activeAdminExists(db: Reader): boolean {
  return (
    db
      .select({ id: staff.id })
      .from(staff)
      .where(and(eq(staff.role, 'admin'), eq(staff.active, true), isNull(staff.deletedAt)))
      .get() !== undefined
  );
}

export async function bootstrapAdmin(
  db: Db,
  input: { name: string; pin: string; force?: boolean; now?: Date },
): Promise<{ id: number; name: string }> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 100) throw new BootstrapError('name_required');
  if (nameTaken(db, name)) throw new BootstrapError('name_in_use');
  if (!input.force && activeAdminExists(db)) throw new BootstrapError('admin_exists');
  const problem = await checkNewPin(db, input.pin);
  if (problem) throw new BootstrapError(problem);
  const pinHash = await hashPin(input.pin);

  // Re-check what could have changed during hashing, and insert, in one transaction.
  return db.transaction((tx) => {
    if (nameTaken(tx, name)) throw new BootstrapError('name_in_use');
    if (!input.force && activeAdminExists(tx)) throw new BootstrapError('admin_exists');
    const at = (input.now ?? new Date()).toISOString();
    const row = tx
      .insert(staff)
      .values({ name, pinHash, role: 'admin', active: true, createdAt: at })
      .returning({ id: staff.id, name: staff.name })
      .get();
    return row;
  });
}
