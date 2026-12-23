/** Payment and split maths of the complete-order dialog (PORT_PLAN.md 20.4 C45 to C48). Money is integer cents. */
import type { ApiPaymentMethod } from '../api/types';

/** The split may be this far off the total, as the server allows (0.5 Br). */
export const SPLIT_TOLERANCE_CENTS = 50;
export const MAX_METHODS = 2;

/** A number a person typed ("50", "12.5", "") in Birr, as cents. Anything unreadable or negative is 0, as `parseFloat(x) || 0` was. */
export function parseBirrToCents(text: string): number {
  const n = parseFloat(text);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
}

/** Cents as the text of an input: `1500`, `12.5`, `0`. */
export function centsToInput(cents: number): string {
  if (cents % 100 === 0) return String(cents / 100);
  return (cents / 100).toFixed(2).replace(/0$/, '');
}

export const totalToCollect = (itemsCents: number, tipCents: number): number => itemsCents + tipCents;

/** Two methods: the first takes everything until the person edits. */
export const initialSplit = (totalCents: number): [number, number] => [totalCents, 0];

/** The person edited one of the two amounts: clamp it to 0 to total and give the rest to the other. */
export function editSplit(which: 1 | 2, text: string, totalCents: number): [number, number] {
  const v = Math.min(parseBirrToCents(text), totalCents);
  return which === 1 ? [v, totalCents - v] : [totalCents - v, v];
}

/** The total changed (the tip was edited): keep the first amount, clamped, and recompute the second. */
export function reclampSplit(firstCents: number, totalCents: number): [number, number] {
  const a1 = Math.max(0, Math.min(firstCents, totalCents));
  return [a1, totalCents - a1];
}

export const splitAddsUp = (a1: number, a2: number, totalCents: number): boolean => Math.abs(a1 + a2 - totalCents) <= SPLIT_TOLERANCE_CENTS;

export type ToggleResult = { selected: string[]; refused?: 'max' | undefined; added?: string | undefined };

/** Tap a payment method: remove it when chosen, add it up to two, refuse a third. */
export function togglePaymentMethod(selected: readonly string[], method: string): ToggleResult {
  if (selected.includes(method)) return { selected: selected.filter((m) => m !== method) };
  if (selected.length >= MAX_METHODS) return { selected: [...selected], refused: 'max' };
  return { selected: [...selected, method], added: method };
}

export const isBankMethod = (methods: readonly ApiPaymentMethod[], name: string): boolean => methods.some((m) => m.name === name && m.needs_receipt);

/** The methods a waitress may pick: only those that need a receipt photo. */
export const waitressMethods = (methods: readonly ApiPaymentMethod[]): ApiPaymentMethod[] => methods.filter((m) => m.needs_receipt);

/** Whether a photo is needed to complete: the order needs one and the person is not the Super Admin. */
export const receiptRequired = (orderNeedsReceipt: boolean, role: string): boolean => orderNeedsReceipt && role !== 'admin';

/** The order the person confirms in: the first problem found, or null when the payment can be sent. */
export type PaymentProblem =
  | 'no_method'
  | 'uploading'
  | 'photo_missing'
  | 'no_bank_method'
  | 'tip_without_name'
  | 'split_mismatch';

export interface PaymentInput {
  role: string;
  methods: readonly ApiPaymentMethod[];
  selected: readonly string[];
  uploading: boolean;
  photos: Readonly<Record<string, unknown>>;
  orderNeedsReceipt: boolean;
  tipCents: number;
  tipWaiter: string;
  split: readonly [number, number];
  totalCents: number;
}

/** Checks in the order of the legacy `confirmCompleteOrder` (the first failing check wins). */
export function checkPayment(p: PaymentInput): { problem: PaymentProblem; method?: string } | null {
  if (!p.selected.length) return { problem: 'no_method' };
  if (p.uploading) return { problem: 'uploading' };
  if (receiptRequired(p.orderNeedsReceipt, p.role)) {
    const missing = p.selected.find((m) => isBankMethod(p.methods, m) && !p.photos[m]);
    if (missing) return { problem: 'photo_missing', method: missing };
  }
  if (p.role === 'waitress') return p.selected.some((m) => isBankMethod(p.methods, m)) ? null : { problem: 'no_bank_method' };
  if (p.tipCents > 0 && p.tipWaiter.trim() === '') return { problem: 'tip_without_name' };
  if (p.selected.length === 2 && !splitAddsUp(p.split[0], p.split[1], p.totalCents)) return { problem: 'split_mismatch' };
  return null;
}

/** The amounts to send: one method takes the whole total; two take the typed split. */
export const amountsToSend = (selectedCount: number, totalCents: number, split: readonly [number, number]): number[] => (selectedCount === 1 ? [totalCents] : [split[0], split[1]]);
