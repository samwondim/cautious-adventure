import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settings } from '../../src/db/schema';
import { businessProfile, formatPhone, listPublicMenu } from '../../src/server/domain/public-menu';
import { DEFAULT_QR_TABLES, parseTableList, qrTables, tableLink } from '../../src/server/domain/qr-tables';
import { TABLE_COOKIE, getScanKey, signTableCookie } from '../../src/server/domain/table-session';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, request, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';
import { addCategory, addMenuItem, setSetting } from '../helpers/seed';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);
const revalidatePath = vi.fn();
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));

import MenuPage from '../../app/(public)/menu/page';
import ScanPage from '../../app/(public)/scan/page';
import QrPage from '../../app/(staff)/admin/qr/page';
import { rotateQrKey, saveQrTableList } from '../../app/(staff)/admin/qr/actions';
import { query } from '../helpers/database';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
  revalidatePath.mockClear();
  await addCategory(app, 'Food', 0);
  await addCategory(app, 'Drinks', 1);
});
afterEach(() => app.cleanup());

describe('the public menu domain', () => {
  it('shows only items that are public, in stock and not deleted, grouped in category order, and leaves out empty categories', async () => {
    await addCategory(app, 'Empty', 2);
    await addMenuItem(app, { name: 'Burger', category: 'Food', priceCents: 125000, sortOrder: 2 });
    await addMenuItem(app, { name: 'Kitfo', category: 'Food', priceCents: 80000, sortOrder: 1 });
    await addMenuItem(app, { name: 'Cola', category: 'Drinks', priceCents: 5000 });
    await addMenuItem(app, { name: 'Hidden', category: 'Food', showPublic: false });
    await addMenuItem(app, { name: 'Sold out', category: 'Food', inStock: false });
    await addMenuItem(app, { name: 'Deleted', category: 'Food', deletedAt: '2026-12-01T00:00:00.000Z' });
    await addMenuItem(app, { name: 'Empty one', category: 'Empty', showPublic: false });
    const menu = await listPublicMenu(app.db);
    expect(menu.map((c) => c.name)).toEqual(['Food', 'Drinks']);
    expect(menu[0]!.items.map((i) => i.name)).toEqual(['Kitfo', 'Burger']);
  });

  it('links a photo only for an item that has one', async () => {
    const withPhoto = await addMenuItem(app, { name: 'With', category: 'Food', image: 'm_1_abc.jpg' });
    await addMenuItem(app, { name: 'Without', category: 'Food', image: null });
    const [first, second] = (await listPublicMenu(app.db))[0]!.items;
    expect(first!.imageUrl).toBe(`/api/menu_image.php?id=${withPhoto}&v=m_1_abc.jpg`);
    expect(second!.imageUrl).toBeNull();
  });

  it('reads the business profile, falls back to the legacy values, and never lets a bad link through', async () => {
    expect(await businessProfile(app.db)).toMatchObject({ name: 'Origin Restaurant', phones: ['+251911778063', '+251963000231'], tiktok: expect.stringContaining('tiktok.com') });
    await setSetting(app, 'business_profile', JSON.stringify({ name: 'Origin', city: 'Addis', phones: ['+251911000000', 'not a phone'], tiktok: 'javascript:alert(1)', instagram: 'https://instagram.com/origin' }));
    const profile = await businessProfile(app.db);
    expect(profile.tiktok).toBeNull();
    expect(profile.instagram).toBe('https://instagram.com/origin');
    expect(profile.phones).toEqual([]); // one bad entry drops the list rather than showing a wrong number
    await setSetting(app, 'business_profile', 'not json');
    expect((await businessProfile(app.db)).name).toBe('Origin Restaurant');
    expect(formatPhone('+251911778063')).toBe('+251 911 778063');
    expect(formatPhone('+12025550123')).toBe('+12025550123');
  });
});

describe('/menu', () => {
  beforeEach(async () => {
    await setSetting(app, 'scan_key', 'KEY-for-tests-1234');
    await addMenuItem(app, { name: 'Special Kitfo', category: 'Food', priceCents: 125000, description: 'Minced beef with butter and spices', image: 'm_1_x.jpg' });
    await addMenuItem(app, { name: 'Plain Tea', category: 'Drinks', priceCents: 3000, description: '', image: null });
    await addMenuItem(app, { name: 'No Photo Dish', category: 'Food', priceCents: 40000, description: 'Tasty', image: null });
    await addMenuItem(app, { name: 'Secret Dish', category: 'Food', showPublic: false });
  });

  it('is open to anyone with no session: standby label, the menu, no guest buttons, a way to scan', async () => {
    const markup = await html(await MenuPage());
    const plain = text(markup);
    expect(plain).toContain('Origin | Standby');
    expect(plain).toContain('Special Kitfo');
    expect(plain).toContain('1,250 Br');
    expect(plain).toContain('Plain Tea');
    expect(plain).not.toContain('Secret Dish');
    expect(plain).not.toContain('Call waiter');
    expect(plain).not.toContain('Ask for the bill');
    expect(markup).toContain('href="/scan"');
    expect(markup).toMatch(/<h1[^>]*>Menu<\/h1>/);
  });

  it('shows a photo link only for the dish that has one', async () => {
    const markup = await html(await MenuPage());
    expect(markup.match(/menu_image\.php/g)?.length).toBeGreaterThanOrEqual(1);
    expect(markup).toContain('id=1&amp;v=m_1_x.jpg');
    expect(markup.match(/aria-label="View a larger photo of/g)).toHaveLength(1);
    expect(markup).not.toContain('v=null');
  });

  it('with a table cookie shows the table label and both guest buttons', async () => {
    request.cookies.set(TABLE_COOKIE, (await signTableCookie(app.db, '12', app.now()))!);
    const plain = text(await html(await MenuPage()));
    expect(plain).toContain('Origin | Table 12');
    expect(plain).toContain('Call waiter');
    expect(plain).toContain('Ask for the bill');
    expect(plain).not.toContain('Origin | Standby');
  });

  it('ignores a forged or expired cookie, and one made before a key rotation', async () => {
    request.cookies.set(TABLE_COOKIE, 'e30.forged');
    expect(text(await html(await MenuPage()))).toContain('Standby');
    request.cookies.set(TABLE_COOKIE, (await signTableCookie(app.db, '12', app.now()))!);
    app.advance(4 * 3600 + 1);
    expect(text(await html(await MenuPage()))).toContain('Standby');
    app.advance(-(4 * 3600 + 1));
    await app.db.update(settings).set({ value: 'another-key' }).where(eq(settings.key, 'scan_key'));
    expect(text(await html(await MenuPage()))).toContain('Standby');
  });

  it('has the footer: phone links, the TikTok link, the year and the city', async () => {
    const markup = await html(await MenuPage());
    expect(markup).toContain('href="tel:+251911778063"');
    expect(text(markup)).toContain('+251 911 778063');
    expect(markup).toContain('href="https://www.tiktok.com/@originrestunant"');
    expect(markup).toContain('rel="noopener noreferrer"');
    expect(text(markup)).toContain('2026 Origin Restaurant | Addis Ababa');
    expect(markup).not.toContain('instagram'); // no Instagram link is set, so none is shown
  });

  it('says so when nothing is on the menu', async () => {
    await query(app.db, 'DELETE FROM menu_items');
    expect(text(await html(await MenuPage()))).toContain('The menu is not available right now.');
  });

  it('keeps its own dark look whatever the theme', async () => {
    // The page is wrapped by the (public) layout, which forces the dark tokens; here it is the page's own markup that matters.
    const { default: PublicLayout } = await import('../../app/(public)/layout');
    expect(await html(PublicLayout({ children: null }))).toContain('data-theme="dark"');
  });
});

describe('/scan', () => {
  it('renders the camera area, the explanation and a link to the menu', async () => {
    const markup = await html(await ScanPage({ searchParams: Promise.resolve({}) }));
    expect(markup).toContain('id="reader"');
    expect(text(markup)).toContain('Scan your table');
    expect(markup).toContain('href="/menu"');
    expect(markup).not.toContain('role="alert"');
  });

  it('explains why the scan failed', async () => {
    expect(text(await html(await ScanPage({ searchParams: Promise.resolve({ problem: 'key' }) })))).toContain("isn't valid any more");
    expect(text(await html(await ScanPage({ searchParams: Promise.resolve({ problem: 'table' }) })))).toContain('no table name');
    expect(text(await html(await ScanPage({ searchParams: Promise.resolve({ problem: 'wait' }) })))).toContain('Too many tries');
    expect(await html(await ScanPage({ searchParams: Promise.resolve({ problem: '<script>' }) }))).not.toContain('<script>alert');
  });
});

describe('/admin/qr', () => {
  it('needs a session and the Super Admin role', async () => {
    expect(await redirectOf(() => QrPage())).toBe('/login?next=%2Fadmin%2Fqr');
    for (const role of ['cashier', 'waitress'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      expect(text(await html(await QrPage()))).toContain('Not allowed');
    }
    resetRequest();
    await signInAs(app, 'Cook', 'kitchen');
    expect(await redirectOf(() => QrPage())).toBe('/kds');
  });

  it('with no key asks to create one and shows no codes', async () => {
    await signInAs(app, 'Boss', 'admin');
    request.headers.set('host', 'menu.example.com');
    const markup = await html(await QrPage());
    expect(text(markup)).toContain('No scan key is set yet');
    expect(text(markup)).toContain('Create QR key');
    expect(markup).not.toContain('QR code for table');
  });

  it('shows one code per table with its name, and the print and rotate controls', async () => {
    await signInAs(app, 'Boss', 'admin');
    await setSetting(app, 'scan_key', 'KEY-for-tests-1234');
    const markup = await html(await QrPage());
    expect(markup.match(/aria-label="QR code for table /g)).toHaveLength(DEFAULT_QR_TABLES.length);
    expect(text(markup)).toContain('Table 27');
    expect(text(markup)).toContain('Rotate QR key');
    expect(text(markup)).toContain('Print sheet');
    expect(text(markup)).toContain('Edit tables');
    expect(markup).not.toContain('KEY-for-tests-1234'); // the key is only inside the codes, not printed as text
    expect(markup.match(/data-variant="default"/g)).toHaveLength(1);
  });

  it('builds the link a code holds from the site address, the key and the table', () => {
    expect(tableLink('https://menu.example.com/', 'K_1-x', 'Garden 1')).toBe('https://menu.example.com/t?key=K_1-x&table=Garden+1');
    expect(tableLink('http://localhost:3000', 'a&b', 'T#2')).toBe('http://localhost:3000/t?key=a%26b&table=T%232');
  });

  it('keeps the configured list of tables, or the default', async () => {
    expect(await qrTables(app.db)).toEqual([...DEFAULT_QR_TABLES]);
    await setSetting(app, 'qr_tables', JSON.stringify(['1', 'Garden 1', '<bad>']));
    expect(await qrTables(app.db)).toEqual(['1', 'Garden 1']);
    await setSetting(app, 'qr_tables', 'garbage');
    expect(await qrTables(app.db)).toEqual([...DEFAULT_QR_TABLES]);
  });

  it('parses a typed list: commas or lines, unique ignoring case, with the first bad entry named', () => {
    expect(parseTableList('1, 2\n3\n\n  Garden 1 ,garden 1')).toEqual({ ok: true, labels: ['1', '2', '3', 'Garden 1'] });
    expect(parseTableList('1, <b>, 3')).toEqual({ ok: false, bad: '<b>' });
    expect(parseTableList('  \n ')).toEqual({ ok: false, bad: null });
    expect(parseTableList(Array.from({ length: 101 }, (_, i) => i + 1).join(','))).toEqual({ ok: false, bad: null });
  });
});

describe('QR Server Actions', () => {
  it('refuse everyone but a signed-in admin', async () => {
    expect(await rotateQrKey()).toMatchObject({ ok: false, error: 'not_authenticated' });
    expect(await saveQrTableList({ text: '1,2' })).toMatchObject({ ok: false, error: 'not_authenticated' });
    for (const role of ['cashier', 'waitress', 'kitchen'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      expect(await rotateQrKey()).toMatchObject({ ok: false, error: 'not_allowed' });
      expect(await saveQrTableList({ text: '1,2' })).toMatchObject({ ok: false, error: 'not_allowed' });
    }
    expect(await getScanKey(app.db)).toBeNull();
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('rotate the key, which ends every table session at once', async () => {
    await signInAs(app, 'Boss', 'admin');
    await setSetting(app, 'scan_key', 'KEY-for-tests-1234');
    const cookie = (await signTableCookie(app.db, '12', app.now()))!;
    expect(await rotateQrKey()).toEqual({ ok: true });
    expect(await getScanKey(app.db)).not.toBe('KEY-for-tests-1234');
    request.cookies.set(TABLE_COOKIE, cookie);
    expect(text(await html(await MenuPage()))).toContain('Standby');
    expect(revalidatePath).toHaveBeenCalledWith('/admin/qr');
  });

  it('save the table list, and refuse a bad one in plain words', async () => {
    await signInAs(app, 'Boss', 'admin');
    expect(await saveQrTableList({ text: '1, 2, Garden 1' })).toEqual({ ok: true, count: 3 });
    expect(await qrTables(app.db)).toEqual(['1', '2', 'Garden 1']);
    const bad = await saveQrTableList({ text: '1, <script>' });
    expect(bad).toMatchObject({ ok: false, error: 'invalid_table' });
    expect(bad.ok === false && bad.message).toContain('1 to 30');
    expect(await saveQrTableList({ text: 5 as unknown as string })).toMatchObject({ ok: false, error: 'invalid_request' });
    expect(await qrTables(app.db)).toEqual(['1', '2', 'Garden 1']);
  });
});

