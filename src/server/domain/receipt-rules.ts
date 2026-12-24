/**
 * Does an order need a payment-receipt photo? (`needs_receipt` in `get_orders`.)
 *
 * The rule is inferred, not documented: the PHP source is missing. The setting
 * `no_receipt_names` is a comma-separated list such as "Beu, Lomi". The data
 * shows how a table name is compared with it. Checked against the real snapshot
 * (completed orders paid by CBE, Telebirr or Hiyaw since receipt capture started
 * on 2026-12-15; 440 orders, 379 receipts):
 *
 *   - exact match only: 61 orders without a receipt would need one, and every
 *     "Lomi 8540" or "BEU2740" would be wrongly asked for a receipt;
 *   - plain prefix: "LOMII 8613" would be exempt, yet it has a receipt;
 *   - a name followed by anything that is not a letter (end of text, a space, a
 *     digit): 51 exempt orders, none has a receipt; all 379 receipts are on
 *     orders the rule says need one. "KLIK" is not on the list, and 12 of its
 *     13 bank orders have a receipt; typos such as "Iomi8340" do not match and
 *     also have receipts.
 *
 * So: case-insensitive, and the table name must start with a listed name that
 * is not immediately followed by another letter. The `payment_methods` setting
 * also matters: when no configured method needs a receipt, no order does.
 */
import type { Executor } from './tx';
import { getSetting } from './settings';

export interface ReceiptRules {
  /** Normalised delivery-company names whose orders never need a receipt. */
  noReceiptNames: string[];
  /** False when no configured payment method needs a receipt. */
  anyMethodNeedsReceipt: boolean;
}

const normalise = (s: string): string => s.trim().replace(/\s+/g, ' ').toLowerCase();

export function parseNoReceiptNames(raw: string | null): string[] {
  return (raw ?? '')
    .split(',')
    .map(normalise)
    .filter(Boolean);
}

/** True when any payment method needs a receipt. A missing or unreadable setting counts as yes (the safe side). */
export function anyMethodNeedsReceipt(raw: string | null): boolean {
  if (!raw) return true;
  try {
    const methods: unknown = JSON.parse(raw);
    if (!Array.isArray(methods) || methods.length === 0) return true;
    return methods.some((m) => typeof m === 'object' && m !== null && (m as { needs_receipt?: unknown }).needs_receipt === true);
  } catch {
    return true;
  }
}

export async function loadReceiptRules(db: Executor): Promise<ReceiptRules> {
  return {
    noReceiptNames: parseNoReceiptNames(await getSetting(db, 'no_receipt_names')),
    anyMethodNeedsReceipt: anyMethodNeedsReceipt(await getSetting(db, 'payment_methods')),
  };
}

export function tableMatchesNoReceiptName(tableNo: string, names: readonly string[]): boolean {
  const table = normalise(tableNo);
  return names.some((name) => table.startsWith(name) && !/^\p{L}/u.test(table.slice(name.length)));
}

export function orderNeedsReceipt(tableNo: string, rules: ReceiptRules): boolean {
  return rules.anyMethodNeedsReceipt && !tableMatchesNoReceiptName(tableNo, rules.noReceiptNames);
}
