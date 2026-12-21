import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { staff } from '../../db/schema';

/** Legacy hashes were made by PHP `password_hash` (`$2y$`), the same algorithm as `$2b$`. */
export function normaliseBcryptPrefix(hash: string): string {
  return hash.startsWith('$2y$') || hash.startsWith('$2x$') ? `$2b$${hash.slice(4)}` : hash;
}

const COST_DEFAULT = 10;

function bcryptCost(): number {
  const n = Number(process.env.PIN_BCRYPT_COST);
  return Number.isInteger(n) && n >= 4 && n <= 15 ? n : COST_DEFAULT;
}

const PIN_PATTERN = /^\d{4,6}$/;

export function isValidPinFormat(pin: unknown): pin is string {
  return typeof pin === 'string' && PIN_PATTERN.test(pin);
}

export function hashPin(pin: string): Promise<string> {
  return bcrypt.hash(pin, bcryptCost());
}

/** bcrypt only reads 72 bytes; cut longer input so the comparison cannot throw. */
export async function verifyPin(pin: string, hash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(pin.slice(0, 72), normaliseBcryptPrefix(hash));
  } catch {
    return false; // malformed hash
  }
}

let dummyHash: Promise<string> | undefined;
let dummyCost = 0;

/**
 * A hash nobody knows the PIN for. Login compares against it when the account
 * is missing, so an unknown user costs as much time as a wrong PIN.
 */
export function getDummyHash(): Promise<string> {
  const cost = bcryptCost();
  if (!dummyHash || dummyCost !== cost) {
    dummyCost = cost;
    dummyHash = bcrypt.hash(randomBytes(24).toString('hex'), cost);
  }
  return dummyHash;
}

/** The staff member (active, not deleted) who already uses this PIN, or null. Compares against every hash. */
export async function findPinOwner(db: Db, pin: string, excludeStaffId?: number): Promise<number | null> {
  const rows = db
    .select({ id: staff.id, pinHash: staff.pinHash })
    .from(staff)
    .where(and(eq(staff.active, true), isNull(staff.deletedAt), isNotNull(staff.pinHash)))
    .all();
  for (const row of rows) {
    if (row.id === excludeStaffId || !row.pinHash) continue;
    if (await verifyPin(pin, row.pinHash)) return row.id;
  }
  return null;
}

export type PinProblem = 'pin_format' | 'pin_in_use';

/** Format (4 to 6 digits) and uniqueness across active staff. Returns the legacy error code, or null if the PIN is fine. */
export async function checkNewPin(db: Db, pin: unknown, excludeStaffId?: number): Promise<PinProblem | null> {
  if (!isValidPinFormat(pin)) return 'pin_format';
  return (await findPinOwner(db, pin, excludeStaffId)) === null ? null : 'pin_in_use';
}
