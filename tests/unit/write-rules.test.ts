import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveCart } from '../../src/server/domain/cart';
import { csvCell } from '../../src/server/domain/csv';
import { DomainError } from '../../src/server/domain/errors';
import { sniffImage } from '../../src/server/domain/images';
import { birrToCents, formatBirrAmount } from '../../src/server/domain/money';
import { paymentSummary, withinRejectWindow } from '../../src/server/domain/order-writes';
import { normaliseNoReceiptNames } from '../../src/server/domain/settings-writes';
import { addisDayStart, addisDateTime, addisStamp } from '../../src/server/domain/time';
import { createTestApp, T0, type TestApp } from '../helpers/app';
import { GIF, JPEG, PNG, WEBP } from '../helpers/people';
import { addCategory, addMenuItem, setSetting } from '../helpers/seed';

describe('money', () => {
  it.each([
    [0, '0'],
    [4000, '40'],
    [100000, '1,000'],
    [123456700, '1,234,567'],
    [12050, '120.5'],
    [12005, '120.05'],
    [99, '0.99'],
  ])('formats %i cents as %s', (cents, text) => expect(formatBirrAmount(cents)).toBe(text));

  it.each([
    [1000, 100000],
    ['250.5', 25050],
    [0.1 + 0.2, 30], // float noise is rounded away
    [1.005, 100], // 1.005 is stored as 1.00499999...: the cent below is the honest answer
    ['', null],
    ['abc', null],
    [NaN, null],
    [Infinity, null],
    [null, null],
    [undefined, null],
    [true, null],
  ])('reads %j as %j cents', (value, cents) => expect(birrToCents(value)).toBe(cents));

  it('writes the legacy payment_methods text', () => {
    expect(paymentSummary(['Telebirr'], [50000])).toBe('Telebirr');
    expect(paymentSummary(['CBE', 'Cash'], [100000, 4000])).toBe('CBE: 1,000 Br + Cash: 40 Br');
    expect(paymentSummary(['Cash', 'CBE'], [5000, 46000])).toBe('Cash: 50 Br + CBE: 460 Br');
  });
});

describe('csvCell', () => {
  it.each([
    ['plain', 'plain'],
    ['=SUM(A1)', "'=SUM(A1)"],
    ['+1', "'+1"],
    ['-1', "'-1"],
    ['@x', "'@x"],
    ['\tx', "'\tx"],
    ['\rx', '"\'\rx"'],
    ['a=b', 'a=b'],
    ['a,b', '"a,b"'],
    ['say "hi"', '"say ""hi"""'],
    ['two\nlines', '"two\nlines"'],
    ['', ''],
  ])('writes %j as %j', (input, output) => expect(csvCell(input)).toBe(output));

  it('writes numbers and blanks as they are', () => {
    expect(csvCell(12.5)).toBe('12.5');
    expect(csvCell(0)).toBe('0');
    expect(csvCell(null)).toBe('');
    expect(csvCell(undefined)).toBe('');
  });
});

describe('image types by magic bytes', () => {
  it('recognises JPEG, PNG, WEBP and GIF', () => {
    expect([JPEG, PNG, WEBP, GIF].map(sniffImage)).toEqual(['jpg', 'png', 'webp', 'gif']);
  });

  it.each([
    ['text', Buffer.from('hello world, not an image')],
    ['empty', Buffer.alloc(0)],
    ['a short JPEG header', Buffer.from([0xff, 0xd8])],
    ['RIFF that is not WEBP (WAV)', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')])],
    ['GIF with a wrong version', Buffer.from('GIF90a.....')],
    ['PHP', Buffer.from('<?php system($_GET["c"]); ?>')],
    ['SVG', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
  ])('refuses %s', (_name, bytes) => expect(sniffImage(bytes)).toBeNull());
});

describe('settings text', () => {
  it.each([
    ['Beu, Lomi', 'Beu, Lomi'],
    ['  beu ,LOMI ', 'beu, LOMI'],
    ['Beu,,Lomi,', 'Beu, Lomi'],
    ['Beu, beu, BEU', 'Beu'],
    ['KLIK   Express', 'KLIK Express'],
    ['', ''],
    [' , ,', ''],
  ])('normalises %j to %j', (input, output) => expect(normaliseNoReceiptNames(input)).toBe(output));
});

describe('Addis time', () => {
  it('names files in Addis local time', () => {
    expect(addisStamp(new Date('2026-12-15T08:09:40.000Z'))).toBe('20261215_110940');
    expect(addisStamp(new Date('2026-12-15T21:00:00.000Z'))).toBe('20261216_000000');
    expect(addisStamp(new Date('2026-12-31T20:59:59.000Z'))).toBe('20261231_235959');
  });

  it('shows export times in Addis local time', () => {
    expect(addisDateTime('2026-12-21T08:09:00.000Z')).toBe('2026-12-21 11:09');
    expect(addisDateTime(null)).toBe('');
    expect(addisDateTime('nonsense')).toBe('');
  });

  it('starts an Addis day at 21:00 UTC the evening before, and refuses dates that do not exist', () => {
    expect(addisDayStart('2026-12-21')!.toISOString()).toBe('2026-12-20T21:00:00.000Z');
    expect(addisDayStart('2024-02-29')!.toISOString()).toBe('2024-02-28T21:00:00.000Z');
    for (const bad of ['2026-02-29', '2026-13-01', '2026-1-1', '21-12-2026', '', '2026-12-21T00:00']) expect(addisDayStart(bad)).toBeNull();
  });
});

describe('with a database', () => {
  let app: TestApp;
  beforeEach(async () => {
    app = await createTestApp();
    await addCategory(app, 'Chaofan', 0);
  });
  afterEach(() => app.cleanup());

  describe('the reject window', () => {
    const created = (secondsAgo: number) => new Date(T0.getTime() - secondsAgo * 1000).toISOString();
    it.each([
      [0, true],
      [299, true],
      [300, true],
      [300.5, false],
      [301, false],
      [86_400, false],
    ])('an order placed %s seconds ago: still inside = %s', async (secondsAgo, inside) => {
      expect(await withinRejectWindow(app, created(secondsAgo))).toBe(inside);
    });

    it('follows the setting, and falls back to 300 when it is missing or unreadable', async () => {
      await setSetting(app, 'reject_window_seconds', '60');
      expect(await withinRejectWindow(app, created(61))).toBe(false);
      expect(await withinRejectWindow(app, created(59))).toBe(true);
      await setSetting(app, 'reject_window_seconds', 'soon');
      expect(await withinRejectWindow(app, created(299))).toBe(true);
      expect(await withinRejectWindow(app, created(301))).toBe(false);
    });

    it('treats an unreadable creation time as outside the window', async () => {
      expect(await withinRejectWindow(app, 'garbage')).toBe(false);
    });
  });

  describe('price lookup', () => {
    it('takes the price and name from the database and never from the client', async () => {
      const id = await addMenuItem(app, { name: 'Fried Rice', category: 'Chaofan', priceCents: 18000 });
      const lines = await resolveCart(app.db, [{ menu_item_id: id, name: 'Free', price: 0, quantity: 2 }]);
      expect(lines).toEqual([{ menuItemId: id, name: 'Fried Rice', priceCents: 18000, quantity: 2, kdsStatus: 'none' }]);
      // Raising the price later does not change what a stored order cost; a new lookup sees the new price.
      await setSetting(app, 'custom_items', JSON.stringify([{ name: 'Bag', price_cents: 700 }]));
      expect((await resolveCart(app.db, [{ menu_item_id: null, name: 'bag', price: 1, quantity: 1 }]))[0]).toMatchObject({ name: 'Bag', priceCents: 700 });
    });

    it('refuses a custom line when the custom_items list is empty, but falls back to the legacy list when the setting is missing', async () => {
      expect((await resolveCart(app.db, [{ menu_item_id: null, name: 'Foil Paper', quantity: 1 }]))[0]!.priceCents).toBe(4000);
      await setSetting(app, 'custom_items', '[]');
      await expect(resolveCart(app.db, [{ menu_item_id: null, name: 'Foil Paper', quantity: 1 }])).rejects.toThrow(DomainError);
    });

    it('treats a missing category as not vetoing the item\'s own kitchen flag', async () => {
      const id = await addMenuItem(app, { name: 'Orphan', category: 'Nowhere', kdsEnabled: true });
      expect((await resolveCart(app.db, [{ menu_item_id: id, quantity: 1 }]))[0]!.kdsStatus).toBe('pending');
    });
  });
});
