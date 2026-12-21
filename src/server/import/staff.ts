/**
 * Rebuild staff accounts from the IDs and names the snapshot references.
 * The export has no staff table, PINs or roles (PORT_PLAN.md section 5.3):
 * - an ID seen as `waiter_id` is a waitress, any other ID is a cashier;
 * - names must be unique, so a second ID with a taken name becomes "Name (id)";
 * - kitchen accounts exist only as names in kds_ready_by and get new IDs;
 * - nobody is admin and every account starts inactive with no PIN.
 */
import type { LegacySnapshot } from './snapshot';
import type { StaffRole } from '../../db/schema';

export interface RebuiltStaff {
  id: number;
  name: string;
  role: StaffRole;
  legacyName: string;
  seenAs: string[];
}

/** Names in kds_ready_by that were shared kitchen logins, not people. */
export const KITCHEN_ACCOUNT_NAMES = ['Kitchen'] as const;

interface Sighting {
  id: number;
  name: string;
  as: 'waiter' | 'completed_by' | 'captured_by';
}

export function collectSightings(snapshot: LegacySnapshot): Sighting[] {
  const out: Sighting[] = [];
  for (const o of snapshot.tables.orders) {
    if (o.waiter_id !== null && o.waiter_name !== null) out.push({ id: o.waiter_id, name: o.waiter_name, as: 'waiter' });
    if (o.completed_by_id !== null && o.completed_by_name !== null) {
      out.push({ id: o.completed_by_id, name: o.completed_by_name, as: 'completed_by' });
    }
  }
  for (const r of snapshot.tables.payment_receipts) {
    out.push({ id: r.captured_by_id, name: r.captured_by_name, as: 'captured_by' });
  }
  return out;
}

export function rebuildStaff(
  sightings: Sighting[],
  kitchenNames: readonly string[] = KITCHEN_ACCOUNT_NAMES,
  nameConflict: 'throw' | 'latest' = 'throw',
): RebuiltStaff[] {
  const byId = new Map<number, { names: Set<string>; seenAs: Set<string>; latest: string }>();
  for (const s of sightings) {
    const entry = byId.get(s.id) ?? { names: new Set(), seenAs: new Set(), latest: s.name };
    entry.names.add(s.name);
    entry.latest = s.name; // sightings arrive in order-id order, so the last one is the most recent
    entry.seenAs.add(s.as);
    byId.set(s.id, entry);
  }

  const taken = new Set<string>();
  const result: RebuiltStaff[] = [];
  for (const id of [...byId.keys()].sort((a, b) => a - b)) {
    const entry = byId.get(id)!;
    if (entry.names.size !== 1 && nameConflict === 'throw') {
      throw new Error(`Staff ID ${id} appears under several names (${[...entry.names].join(', ')}); decide which is right before importing`);
    }
    const legacyName = nameConflict === 'latest' ? entry.latest : [...entry.names][0]!;
    const name = taken.has(legacyName.toLowerCase()) ? `${legacyName} (${id})` : legacyName;
    taken.add(name.toLowerCase());
    result.push({
      id,
      name,
      role: entry.seenAs.has('waiter') ? 'waitress' : 'cashier',
      legacyName,
      seenAs: [...entry.seenAs].sort(),
    });
  }

  let nextId = Math.max(0, ...result.map((s) => s.id)) + 1;
  for (const kitchenName of kitchenNames) {
    if (taken.has(kitchenName.toLowerCase())) throw new Error(`Kitchen account name "${kitchenName}" collides with a staff name`);
    taken.add(kitchenName.toLowerCase());
    result.push({ id: nextId++, name: kitchenName, role: 'kitchen', legacyName: kitchenName, seenAs: ['kds_ready_by'] });
  }
  return result;
}
