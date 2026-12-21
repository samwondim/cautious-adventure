import { describe, expect, it } from 'vitest';
import { anyMethodNeedsReceipt, orderNeedsReceipt, parseNoReceiptNames, tableMatchesNoReceiptName } from '../../src/server/domain/receipt-rules';

const names = parseNoReceiptNames('Beu, Lomi');

describe('no_receipt_names matching (inferred from the real data, see receipt-rules.ts)', () => {
  it('parses a comma-separated list, trimming and lower-casing, and ignores empty entries', () => {
    expect(parseNoReceiptNames(' Beu ,Lomi,, ')).toEqual(['beu', 'lomi']);
    expect(parseNoReceiptNames('')).toEqual([]);
    expect(parseNoReceiptNames(null)).toEqual([]);
  });

  // Table names taken from the real orders, with what the data says about their receipts.
  it.each(['Lomi', 'LOMI', 'lomi', 'Beu', 'BEU', 'Lomi 8540', 'LOMI 8824', 'Beu 8111', 'BEU2740', 'Lomi3', 'lomi1530', 'Lomi 5', '  Lomi   8000  '])(
    'exempts %j',
    (table) => expect(tableMatchesNoReceiptName(table, names)).toBe(true),
  );

  it.each(['Klik', 'KLIK', 'KLIK72159', '9', '26', 'Out', 'Takeaway', 'Iomi8340', 'Iomi 8338', 'LOMII 8613', 'Limi', 'Beuty', 'Belomi', 'Walking Lomi', ''])(
    'does not exempt %j',
    (table) => expect(tableMatchesNoReceiptName(table, names)).toBe(false),
  );

  it('an empty list exempts nothing', () => {
    expect(tableMatchesNoReceiptName('Lomi', [])).toBe(false);
  });

  it('supports a multi-word name', () => {
    expect(tableMatchesNoReceiptName('Delivery Co 12', parseNoReceiptNames('Delivery Co'))).toBe(true);
    expect(tableMatchesNoReceiptName('Delivery', parseNoReceiptNames('Delivery Co'))).toBe(false);
  });
});

describe('payment_methods setting', () => {
  const methods = (...flags: boolean[]) => JSON.stringify(flags.map((needs_receipt, i) => ({ name: `M${i}`, needs_receipt })));

  it('is true when any method needs a receipt', () => {
    expect(anyMethodNeedsReceipt(methods(false, true))).toBe(true);
  });
  it('is false when none does', () => {
    expect(anyMethodNeedsReceipt(methods(false, false))).toBe(false);
  });
  it('is true (the safe side) when the setting is missing, empty or unreadable', () => {
    for (const raw of [null, '', '[]', 'not json', '{"a":1}']) expect(anyMethodNeedsReceipt(raw)).toBe(true);
  });
});

describe('orderNeedsReceipt', () => {
  it('combines both settings', () => {
    expect(orderNeedsReceipt('5', { noReceiptNames: names, anyMethodNeedsReceipt: true })).toBe(true);
    expect(orderNeedsReceipt('Lomi 1', { noReceiptNames: names, anyMethodNeedsReceipt: true })).toBe(false);
    expect(orderNeedsReceipt('5', { noReceiptNames: names, anyMethodNeedsReceipt: false })).toBe(false);
  });
});
