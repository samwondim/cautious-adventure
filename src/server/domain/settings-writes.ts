/** The two settings the cashier page edits: waitress ordering, and the delivery names that skip receipts. */
import type { Db } from '../../db/client';
import { DomainError } from './errors';
import { getSetting, setSetting } from './settings';

export const NO_RECEIPT_NAMES_MAX = 500;

export function setWaitressManualOrder(db: Db, enabled: boolean): void {
  setSetting(db, 'waitress_manual_order', enabled ? '1' : '0');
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

export function saveNoReceiptNames(db: Db, raw: string): string {
  const names = normaliseNoReceiptNames(raw);
  if (names.length > NO_RECEIPT_NAMES_MAX) throw new DomainError('list_too_long');
  setSetting(db, 'no_receipt_names', names);
  return names;
}

export const readNoReceiptNames = (db: Db): string => getSetting(db, 'no_receipt_names') ?? '';
