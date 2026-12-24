/** The two settings the cashier page edits: waitress ordering, and the delivery names that skip receipts. */
import type { Executor } from './tx';
import { DomainError } from './errors';
import { getSetting, setSetting } from './settings';

export const NO_RECEIPT_NAMES_MAX = 500;

export async function setWaitressManualOrder(db: Executor, enabled: boolean): Promise<void> {
  await setSetting(db, 'waitress_manual_order', enabled ? '1' : '0');
}

/** `" beu,Lomi , ,BEU"` becomes `"beu, Lomi"`: trimmed, spaces collapsed, empty and repeated names dropped, joined with ", ". */
export function normaliseNoReceiptNames(raw: string): string {
  const seen = new Set<string>();
  const names: string[] = [];
  for (const part of raw.split(',')) {
    const name = part.trim().replace(/\s+/g, ' ');
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    names.push(name);
  }
  return names.join(', ');
}

export async function saveNoReceiptNames(db: Executor, raw: string): Promise<string> {
  const names = normaliseNoReceiptNames(raw);
  if (names.length > NO_RECEIPT_NAMES_MAX) throw new DomainError('list_too_long');
  await setSetting(db, 'no_receipt_names', names);
  return names;
}

export const readNoReceiptNames = async (db: Executor): Promise<string> => await getSetting(db, 'no_receipt_names') ?? '';
