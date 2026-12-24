import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getSetting } from '../../src/server/domain/settings';
import { createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, get, post, type Person } from '../helpers/people';
import { setSetting } from '../helpers/seed';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, kitchen: Person;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier');
  netsi = await addAndLogin(app, 'netsi', 'waitress');
  kitchen = await addAndLogin(app, 'kitchen', 'kitchen');
});
afterEach(() => app.cleanup());

describe('waitress_manual_toggle', () => {
  it('switches waitress ordering on and off for admin and cashier, and answers the new state', async () => {
    expect((await post('waitress_manual_toggle', cashier, { enabled: true })).body).toEqual({ ok: true, enabled: true });
    expect(await getSetting(app.db, 'waitress_manual_order')).toBe('1');
    expect((await post('waitress_manual_toggle', admin, { enabled: false })).body).toEqual({ ok: true, enabled: false });
    expect(await getSetting(app.db, 'waitress_manual_order')).toBe('0');
    expect((await post('waitress_manual_toggle', admin, { enabled: 1 })).body.enabled).toBe(true);
  });

  it('is refused to a waitress and the kitchen, and needs a boolean', async () => {
    expect((await post('waitress_manual_toggle', netsi, { enabled: true })).body.error).toBe('not_allowed');
    expect((await post('waitress_manual_toggle', kitchen, { enabled: true })).body.error).toBe('not_allowed');
    expect((await post('waitress_manual_toggle', null, { enabled: true })).body.error).toBe('not_authenticated');
    expect((await post('waitress_manual_toggle', admin, { enabled: 'maybe' })).body.error).toBe('invalid_request');
    expect((await post('waitress_manual_toggle', admin, {})).body.error).toBe('invalid_request');
  });

  it('shows up in get_orders', async () => {
    await post('waitress_manual_toggle', admin, { enabled: true });
    expect((await get('get_orders', netsi)).body.waitress_manual).toBe(true);
  });
});

describe('no_receipt_names', () => {
  it('GET returns the stored list to admin, cashier and waitress', async () => {
    await setSetting(app, 'no_receipt_names', 'Beu, Lomi');
    for (const who of [admin, cashier, netsi]) expect((await get('no_receipt_names', who)).body).toEqual({ ok: true, names: 'Beu, Lomi' });
  });

  it('GET answers an empty string when nothing is stored, and refuses the kitchen', async () => {
    expect((await get('no_receipt_names', admin)).body).toEqual({ ok: true, names: '' });
    expect((await get('no_receipt_names', kitchen)).body.error).toBe('not_allowed');
    expect((await get('no_receipt_names', null)).body.error).toBe('not_authenticated');
  });

  it('POST normalises the list to "Beu, Lomi" form and stores it', async () => {
    expect((await post('no_receipt_names', cashier, { names: '  Beu ,lomi,,  KLIK   Express , BEU ' })).body).toEqual({ ok: true, names: 'Beu, lomi, KLIK Express' });
    expect(await getSetting(app.db, 'no_receipt_names')).toBe('Beu, lomi, KLIK Express');
    expect((await post('no_receipt_names', admin, { names: '' })).body).toEqual({ ok: true, names: '' });
    expect(await getSetting(app.db, 'no_receipt_names')).toBe('');
  });

  it('POST is admin and cashier only', async () => {
    expect((await post('no_receipt_names', netsi, { names: 'Beu' })).body.error).toBe('not_allowed');
    expect((await post('no_receipt_names', kitchen, { names: 'Beu' })).body.error).toBe('not_allowed');
    expect((await post('no_receipt_names', admin, {})).body.error).toBe('invalid_request');
  });

  it('POST answers list_too_long above 500 characters, and accepts exactly 500', async () => {
    const names = (n: number) => Array.from({ length: n }, (_, i) => `N${String(i).padStart(3, '0')}`).join(', '); // 6 characters each with ", "
    const ok = names(83).slice(0, 500).replace(/, $/, '');
    expect(ok.length).toBeLessThanOrEqual(500);
    expect((await post('no_receipt_names', admin, { names: ok })).body.ok).toBe(true);
    expect(await post('no_receipt_names', admin, { names: 'x'.repeat(501) })).toMatchObject({ status: 400, body: { ok: false, error: 'list_too_long' } });
    expect(await getSetting(app.db, 'no_receipt_names')).toBe(ok);
    expect((await post('no_receipt_names', admin, { names: 'x'.repeat(500) })).body.ok).toBe(true);
  });

  it('a saved list changes which orders need a receipt', async () => {
    await post('no_receipt_names', admin, { names: 'Lomi' });
    const { addOrder } = await import('../helpers/seed');
    await addOrder(app, { table: 'LOMI 8824', waiterId: netsi.id });
    await addOrder(app, { table: 'KLIK', waiterId: netsi.id });
    const orders = (await get('get_orders', admin)).body.orders as { table_no: string; needs_receipt: boolean }[];
    expect(orders.map((o) => [o.table_no, o.needs_receipt])).toEqual([['LOMI 8824', false], ['KLIK', true]]);
  });
});
