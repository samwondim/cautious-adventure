import { describe, expect, it } from 'vitest';
import type { ApiPaymentMethod } from '../../../src/lib/api/types';
import { amountsToSend, centsToInput, checkPayment, editSplit, initialSplit, isBankMethod, parseBirrToCents, receiptRequired, reclampSplit, splitAddsUp, togglePaymentMethod, waitressMethods, type PaymentInput } from '../../../src/lib/screens/payment';

const methods: ApiPaymentMethod[] = [
  { name: 'Cash', needs_receipt: false, icon: null },
  { name: 'Telebirr', needs_receipt: true, icon: null },
  { name: 'CBE', needs_receipt: true, icon: null },
];

describe('money text', () => {
  it('reads what a person types as cents; junk and negatives are 0', () => {
    expect(parseBirrToCents('50')).toBe(5000);
    expect(parseBirrToCents('12.5')).toBe(1250);
    expect(parseBirrToCents(' 7.005 ')).toBe(701);
    expect(parseBirrToCents('')).toBe(0);
    expect(parseBirrToCents('abc')).toBe(0);
    expect(parseBirrToCents('-3')).toBe(0);
  });

  it('writes cents back as input text', () => {
    expect(centsToInput(150000)).toBe('1500');
    expect(centsToInput(1250)).toBe('12.5');
    expect(centsToInput(1205)).toBe('12.05');
    expect(centsToInput(0)).toBe('0');
  });
});

describe('split', () => {
  it('starts with everything on the first method', () => {
    expect(initialSplit(114100)).toEqual([114100, 0]);
  });

  it('editing one amount gives the rest to the other, clamped to 0..total', () => {
    expect(editSplit(1, '1000', 114100)).toEqual([100000, 14100]);
    expect(editSplit(2, '141', 114100)).toEqual([100000, 14100]);
    expect(editSplit(1, '99999', 114100)).toEqual([114100, 0]);
    expect(editSplit(2, 'x', 114100)).toEqual([114100, 0]);
  });

  it('a new tip keeps the first amount and recomputes the second, never negative', () => {
    expect(reclampSplit(100000, 119100)).toEqual([100000, 19100]);
    expect(reclampSplit(100000, 90000)).toEqual([90000, 0]);
  });

  it('adds up within half a Birr, as the server allows', () => {
    expect(splitAddsUp(100000, 14100, 114100)).toBe(true);
    expect(splitAddsUp(100000, 14050, 114100)).toBe(true);
    expect(splitAddsUp(100000, 14049, 114100)).toBe(false);
  });

  it('one method takes the whole total; two take the typed split', () => {
    expect(amountsToSend(1, 5000, [1, 2])).toEqual([5000]);
    expect(amountsToSend(2, 5000, [3000, 2000])).toEqual([3000, 2000]);
  });
});

describe('methods', () => {
  it('toggles up to two and refuses a third', () => {
    expect(togglePaymentMethod([], 'Cash')).toEqual({ selected: ['Cash'], added: 'Cash' });
    expect(togglePaymentMethod(['Cash', 'CBE'], 'CBE')).toEqual({ selected: ['Cash'] });
    expect(togglePaymentMethod(['Cash', 'CBE'], 'Telebirr')).toEqual({ selected: ['Cash', 'CBE'], refused: 'max' });
  });

  it('bank methods come from the setting, and a waitress sees only those', () => {
    expect(isBankMethod(methods, 'CBE')).toBe(true);
    expect(isBankMethod(methods, 'Cash')).toBe(false);
    expect(isBankMethod(methods, 'Nope')).toBe(false);
    expect(waitressMethods(methods).map((m) => m.name)).toEqual(['Telebirr', 'CBE']);
  });

  it('a receipt is required unless the order is exempt or the person is the Super Admin', () => {
    expect(receiptRequired(true, 'cashier')).toBe(true);
    expect(receiptRequired(true, 'admin')).toBe(false);
    expect(receiptRequired(false, 'cashier')).toBe(false);
  });
});

describe('checkPayment: the legacy order of checks', () => {
  const base: PaymentInput = { role: 'cashier', methods, selected: ['Cash'], uploading: false, photos: {}, orderNeedsReceipt: true, tipCents: 0, tipWaiter: '', split: [5000, 0], totalCents: 5000 };

  it('passes a cash payment', () => {
    expect(checkPayment(base)).toBeNull();
  });

  it.each([
    ['nothing chosen', { selected: [] }, { problem: 'no_method' }],
    ['a photo still uploading', { selected: ['CBE'], uploading: true }, { problem: 'uploading' }],
    ['a bank method with no photo', { selected: ['CBE'] }, { problem: 'photo_missing', method: 'CBE' }],
    ['a tip with no name', { tipCents: 500, tipWaiter: '  ' }, { problem: 'tip_without_name' }],
    ['a split that does not add up', { selected: ['Cash', 'Telebirr'], photos: { Telebirr: {} }, split: [1000, 1000] as [number, number] }, { problem: 'split_mismatch' }],
  ] as const)('refuses %s', (_name, change, expected) => {
    expect(checkPayment({ ...base, ...(change as Partial<PaymentInput>) })).toEqual(expected);
  });

  it('the Super Admin and an exempt table need no photo', () => {
    expect(checkPayment({ ...base, role: 'admin', selected: ['CBE'] })).toBeNull();
    expect(checkPayment({ ...base, orderNeedsReceipt: false, selected: ['CBE'] })).toBeNull();
  });

  it('a waitress needs a bank method and a photo, and is never asked for a tip or a split', () => {
    const w = { ...base, role: 'waitress', selected: ['CBE'], photos: { CBE: {} }, tipCents: 900, tipWaiter: '' };
    expect(checkPayment(w)).toBeNull();
    expect(checkPayment({ ...w, photos: {} })).toEqual({ problem: 'photo_missing', method: 'CBE' });
    expect(checkPayment({ ...w, selected: ['Cash'] })).toEqual({ problem: 'no_bank_method' });
  });
});
