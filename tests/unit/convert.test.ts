import { describe, expect, it } from 'vitest';
import {
  addisToUtc,
  decimalToCents,
  flag,
  legacyDay,
  utcToAddisDay,
} from '../../src/server/import/convert';

describe('decimalToCents', () => {
  it.each([
    ['710.00', 71000],
    ['0.00', 0],
    ['390', 39000],
    ['12.5', 1250],
    ['0.07', 7],
    ['-3.20', -320],
    ['11753152.00', 1175315200],
  ])('%s -> %i', (input, cents) => expect(decimalToCents(input)).toBe(cents));

  it('is exact where floating point is not', () => {
    expect(decimalToCents('0.29')).toBe(29); // 0.29 * 100 === 28.999999999999996
  });

  it.each(['', '1.234', 'abc', '1,000.00', ' 1.00', '1.'])('rejects %j', (input) => {
    expect(() => decimalToCents(input)).toThrow();
  });
});

describe('Addis time conversion', () => {
  it('shifts legacy local time back 3 hours to UTC', () => {
    expect(addisToUtc('2026-09-10 16:06:13')).toBe('2026-09-10T13:06:13.000Z');
  });

  it('crosses midnight into the previous UTC day', () => {
    expect(addisToUtc('2026-12-18 01:30:00')).toBe('2026-12-17T22:30:00.000Z');
  });

  it('round-trips to the same Addis calendar day', () => {
    for (const legacy of ['2026-12-18 00:00:00', '2026-12-18 02:59:59', '2026-12-18 23:59:59']) {
      expect(utcToAddisDay(addisToUtc(legacy))).toBe(legacyDay(legacy));
    }
  });

  it.each(['2026-09-10T16:06:13', '2026-09-10', '2026-02-30 10:00:00', '2026-13-01 10:00:00'])('rejects %j', (input) => {
    expect(() => addisToUtc(input)).toThrow();
  });
});

describe('flag', () => {
  it('maps 0 and 1', () => {
    expect(flag(0)).toBe(false);
    expect(flag(1)).toBe(true);
  });
  it('rejects anything else', () => expect(() => flag(2)).toThrow());
});
