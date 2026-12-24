import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requests } from '../../src/db/schema';
import { tableLinkTarget } from '../../src/lib/scan-link';
import { GUEST_COOLDOWN_SECONDS, GUEST_IP_LIMIT, createGuestRequest } from '../../src/server/domain/guest-requests';
import { listOpenRequests, clearRequest } from '../../src/server/domain/requests';
import { TABLE_COOKIE, TABLE_SESSION_SECONDS, cleanTableLabel, getScanKey, readTableCookie, rotateScanKey, scanKeyMatches, signTableCookie } from '../../src/server/domain/table-session';
import { createTestApp, T0, type TestApp } from '../helpers/app';
import { request, resetRequest } from '../helpers/next-headers-mock';
import { setSetting } from '../helpers/seed';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);

import { GET as scanLink } from '../../app/t/route';
import { sendGuestRequest } from '../../app/(public)/menu/actions';
import { query } from '../helpers/database';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
  await setSetting(app, 'scan_key', 'KEY-for-tests-1234');
});
afterEach(() => app.cleanup());

const hit = (query: string, ip = '10.1.1.1') => scanLink(new Request(`http://localhost:3000/t?${query}`, { headers: { host: 'localhost:3000', 'x-forwarded-for': ip } }));
const cookieValue = (res: Response) => /origin_table=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1];

describe('the QR link /t', () => {
  it('with the right key sets a signed HttpOnly Lax cookie for 4 hours and goes to the menu', async () => {
    const res = await hit('key=KEY-for-tests-1234&table=12');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/menu');
    const header = res.headers.get('set-cookie')!;
    expect(header).toContain('HttpOnly');
    expect(header).toContain('SameSite=Lax');
    expect(header).toContain(`Max-Age=${TABLE_SESSION_SECONDS}`);
    expect(header).toContain('Path=/');
    expect((await readTableCookie(app.db, decodeURIComponent(cookieValue(res)!), app.now()))?.table).toBe('12');
  });

  it('with a wrong key, no key, a wrong-length key or a different case goes to /scan and sets no cookie', async () => {
    for (const q of ['key=wrong&table=12', 'table=12', 'key=&table=12', 'key=KEY-for-tests-1234x&table=12', 'key=key-for-tests-1234&table=12', 'key=KEY-for-tests-123&table=12']) {
      const res = await hit(q);
      expect(res.status, q).toBe(303);
      expect(res.headers.get('location'), q).toBe('/scan?problem=key');
      expect(res.headers.get('set-cookie'), q).toBeNull();
    }
  });

  it('with a missing or unusable table goes to /scan', async () => {
    for (const q of ['key=KEY-for-tests-1234', 'key=KEY-for-tests-1234&table=', 'key=KEY-for-tests-1234&table=%3Cscript%3E', `key=KEY-for-tests-1234&table=${'x'.repeat(31)}`]) {
      const res = await hit(q);
      expect(res.headers.get('location'), q).toBe('/scan?problem=table');
      expect(res.headers.get('set-cookie')).toBeNull();
    }
  });

  it('works for no table gate when no key is configured', async () => {
    await query(app.db, "DELETE FROM settings WHERE setting_key = 'scan_key'");
    expect((await hit('key=anything&table=12')).headers.get('location')).toBe('/scan?problem=key');
  });

  it('turns an address away after too many wrong keys, but a right key never counts', async () => {
    for (let i = 0; i < 25; i++) await hit(`key=bad${i}&table=1`, '9.9.9.9');
    expect((await hit('key=KEY-for-tests-1234&table=1', '9.9.9.9')).headers.get('location')).toBe('/scan?problem=wait');
    for (let i = 0; i < 30; i++) expect((await hit('key=KEY-for-tests-1234&table=1', '8.8.8.8')).headers.get('location')).toBe('/menu');
  });
});

describe('the signed table cookie', () => {
  it('names the table and expires after 4 hours', async () => {
    const value = (await signTableCookie(app.db, 'Garden 1', app.now()))!;
    expect(await readTableCookie(app.db, value, app.now())).toMatchObject({ table: 'Garden 1' });
    const justBefore = new Date(T0.getTime() + TABLE_SESSION_SECONDS * 1000 - 1000);
    expect(await readTableCookie(app.db, value, justBefore)).not.toBeNull();
    expect(await readTableCookie(app.db, value, new Date(T0.getTime() + TABLE_SESSION_SECONDS * 1000))).toBeNull();
  });

  it('cannot be forged: a changed label, a changed expiry, a copied signature or junk is refused', async () => {
    const value = (await signTableCookie(app.db, '12', app.now()))!;
    const [payload, sig] = value.split('.') as [string, string];
    const other = (await signTableCookie(app.db, '13', app.now()))!.split('.')[0]!;
    const longer = Buffer.from(JSON.stringify({ t: '12', e: 9_999_999_999 })).toString('base64url');
    for (const bad of [`${other}.${sig}`, `${longer}.${sig}`, `${payload}.${sig.slice(0, -2)}AA`, payload, `.${sig}`, '', 'a.b.c', `${payload}.`, 'x'.repeat(500)]) {
      expect(await readTableCookie(app.db, bad, app.now()), bad.slice(0, 30)).toBeNull();
    }
    expect(await readTableCookie(app.db, null, app.now())).toBeNull();
    expect(await readTableCookie(app.db, undefined, app.now())).toBeNull();
  });

  it('is no good once the scan key is rotated, and a cookie made with another key never validates', async () => {
    const value = (await signTableCookie(app.db, '12', app.now()))!;
    await rotateScanKey(app.db);
    expect(await getScanKey(app.db)).not.toBe('KEY-for-tests-1234');
    expect(await readTableCookie(app.db, value, app.now())).toBeNull();
    // and the old QR link no longer works
    expect(await scanKeyMatches(app.db, 'KEY-for-tests-1234')).toBe(false);
    expect((await hit('key=KEY-for-tests-1234&table=12')).headers.get('location')).toBe('/scan?problem=key');
    const fresh = (await getScanKey(app.db))!;
    expect((await hit(`key=${fresh}&table=12`)).headers.get('location')).toBe('/menu');
  });

  it('cannot be made, or read, when no scan key is set', async () => {
    await query(app.db, "DELETE FROM settings WHERE setting_key = 'scan_key'");
    expect(await signTableCookie(app.db, '12', app.now())).toBeNull();
    expect(await readTableCookie(app.db, 'e30.AAAA', app.now())).toBeNull();
    await rotateScanKey(app.db);
    expect(await getScanKey(app.db)).toMatch(/^[A-Za-z0-9_-]{24}$/);
  });

  it('limits what a table label may hold', () => {
    for (const ok of ['1', '12', 'Garden 1', 'T-4', 'VIP #2', 'ሰላም 3', ' 5 ']) expect(cleanTableLabel(ok), ok).not.toBeNull();
    expect(cleanTableLabel('a \n  b')).toBe('a b'); // spaces and line breaks collapse to one space
    for (const bad of ['', '   ', '<b>', 'a;b', 'x'.repeat(31), 5, null, undefined, '../x', 'a=b&c']) expect(cleanTableLabel(bad), String(bad)).toBeNull();
  });
});

describe('the scanner only follows links to this site', () => {
  const site = 'https://menu.example.com';
  it('accepts a table link on this site, absolute or relative', () => {
    expect(tableLinkTarget('https://menu.example.com/t?key=K&table=12', site)).toBe('/t?key=K&table=12');
    expect(tableLinkTarget('/t?key=K&table=Garden%201', site)).toBe('/t?key=K&table=Garden%201');
  });

  it('refuses another host, port, scheme, path, a missing key or table, scripts and plain text', () => {
    for (const bad of [
      'https://evil.example/t?key=K&table=1',
      'https://menu.example.com.evil.example/t?key=K&table=1',
      'https://menu.example.com@evil.example/t?key=K&table=1',
      'http://menu.example.com/t?key=K&table=1',
      'https://menu.example.com:8443/t?key=K&table=1',
      'https://menu.example.com/menu?key=K&table=1',
      'https://menu.example.com/t/../admin?key=K&table=1',
      'https://menu.example.com/t?key=K',
      'https://menu.example.com/t?table=1',
      'javascript:alert(1)',
      'data:text/html,<script>1</script>',
      '//evil.example/t?key=K&table=1',
      'just some text',
      '',
    ]) {
      expect(tableLinkTarget(bad, site), bad).toBeNull();
    }
  });
});

describe('guest requests (the menu buttons)', () => {
  const asTable = async (table: string, ip = '10.2.2.2') => {
    request.cookies.set(TABLE_COOKIE, (await signTableCookie(app.db, table, app.now()))!);
    request.headers = new Headers({ 'x-forwarded-for': ip });
  };

  it('are refused without a table cookie, with a forged one, an expired one, and after a key rotation', async () => {
    expect(await sendGuestRequest({ kind: 'waiter' })).toMatchObject({ ok: false, error: 'no_table' });
    request.cookies.set(TABLE_COOKIE, 'forged.value');
    expect(await sendGuestRequest({ kind: 'waiter' })).toMatchObject({ ok: false, error: 'no_table' });
    await asTable('5');
    app.advance(TABLE_SESSION_SECONDS + 1);
    expect(await sendGuestRequest({ kind: 'waiter' })).toMatchObject({ ok: false, error: 'no_table' });
    app.advance(-(TABLE_SESSION_SECONDS + 1));
    await asTable('5');
    await rotateScanKey(app.db);
    expect(await sendGuestRequest({ kind: 'bill' })).toMatchObject({ ok: false, error: 'no_table' });
    expect(await app.db.select().from(requests).orderBy(requests.id)).toEqual([]);
  });

  it('add a request row the cashier screen shows, for the table in the cookie and nothing the guest says', async () => {
    await asTable('12');
    const waiter = await sendGuestRequest({ kind: 'waiter' });
    expect(waiter).toMatchObject({ ok: true, message: expect.stringContaining('waiter') });
    expect(await listOpenRequests(app)).toEqual([{ id: expect.any(Number), type: 'Call Waiter', table_no: '12' }]);
    app.advance(GUEST_COOLDOWN_SECONDS + 1);
    await asTable('12');
    expect(await sendGuestRequest({ kind: 'bill' })).toMatchObject({ ok: true, message: expect.stringContaining('bill') });
    expect((await listOpenRequests(app)).map((r) => [r.type, r.table_no])).toEqual([['Call Waiter', '12'], ['The Bill', '12']]);
  });

  it('refuse a kind that is not one of the two, and a table smuggled in the input', async () => {
    await asTable('12');
    expect(await sendGuestRequest({ kind: 'drink' as 'waiter' })).toMatchObject({ ok: false, error: 'invalid_request' });
    await sendGuestRequest({ kind: 'waiter', table: '99' } as unknown as { kind: 'waiter' });
    expect((await app.db.select().from(requests).orderBy(requests.id)).map((r) => r.tableNo)).toEqual(['12']);
  });

  it('allow one open request per table and type: a repeat says it was already sent', async () => {
    await asTable('12');
    await sendGuestRequest({ kind: 'waiter' });
    app.advance(GUEST_COOLDOWN_SECONDS + 5);
    await asTable('12');
    const again = await sendGuestRequest({ kind: 'waiter' });
    expect(again).toMatchObject({ ok: false, error: 'request_already_open' });
    expect(again.ok === false && again.message).toContain('already told the staff');
    expect(await app.db.select().from(requests).orderBy(requests.id)).toHaveLength(1);
    // once the cashier clears it, the guest may ask again
    await clearRequest(app, (await app.db.select().from(requests).orderBy(requests.id))[0]!.id);
    await asTable('12');
    expect(await sendGuestRequest({ kind: 'waiter' })).toMatchObject({ ok: true });
  });

  it('keep a 60 second cooldown per table, not per type, and other tables are not held up', async () => {
    await asTable('12');
    await sendGuestRequest({ kind: 'waiter' });
    app.advance(30);
    await asTable('12');
    const wait = await sendGuestRequest({ kind: 'bill' });
    expect(wait).toMatchObject({ ok: false, error: 'request_cooldown' });
    expect(wait.ok === false && wait.message).toContain('wait a minute');
    await asTable('13');
    expect(await sendGuestRequest({ kind: 'bill' })).toMatchObject({ ok: true });
    app.advance(31);
    await asTable('12');
    expect(await sendGuestRequest({ kind: 'bill' })).toMatchObject({ ok: true });
  });

  it('limit each address to a few requests in 15 minutes, across tables', async () => {
    for (let i = 0; i < GUEST_IP_LIMIT; i++) {
      await asTable(`T${i}`, '7.7.7.7');
      expect(await sendGuestRequest({ kind: 'waiter' })).toMatchObject({ ok: true });
    }
    await asTable('T-last', '7.7.7.7');
    expect(await sendGuestRequest({ kind: 'waiter' })).toMatchObject({ ok: false, error: 'too_many_requests' });
    await asTable('T-other', '6.6.6.6');
    expect(await sendGuestRequest({ kind: 'waiter' })).toMatchObject({ ok: true });
    app.advance(15 * 60 + 1);
    await asTable('T-late', '7.7.7.7');
    expect(await sendGuestRequest({ kind: 'waiter' })).toMatchObject({ ok: true });
  });

  it('createGuestRequest reports how long to wait', async () => {
    await createGuestRequest(app, { table: '1', kind: 'waiter', ip: null });
    app.advance(20);
    try {
      await createGuestRequest(app, { table: '1', kind: 'bill', ip: null });
      expect.unreachable();
    } catch (err) {
      expect(err).toMatchObject({ code: 'request_cooldown', extra: { retry_after_seconds: 40 } });
    }
    expect(await app.db.select().from(requests).where(eq(requests.tableNo, '1')).orderBy(requests.id)).toHaveLength(1);
  });
});
