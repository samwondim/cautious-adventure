import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/app';
import { redirectOf, resetRequest } from '../helpers/next-headers-mock';
import { html, signInAs, text } from '../helpers/pages';

vi.mock('next/headers', async () => (await import('../helpers/next-headers-mock')).nextHeadersMock);
vi.mock('next/navigation', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/navigation')>()), useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }) }));

import CashierPage from '../../app/cashier/page';
import { OrderBuilder } from '../../src/components/screens/cashier/OrderBuilder';
import { OrderCard, type OrderCardProps } from '../../src/components/screens/cashier/OrderCard';
import { RequestPills } from '../../src/components/screens/cashier/RequestPills';
import type { ApiMenuItem, ApiOrder } from '../../src/lib/api/types';
import { addMenuItem as addToCart } from '../../src/lib/screens/cart';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
  resetRequest();
});
afterEach(() => app.cleanup());

describe('/cashier access', () => {
  it('sends a visitor with no session to the sign-in page and back', async () => {
    expect(await redirectOf(() => CashierPage())).toBe('/login?next=%2Fcashier');
  });

  it('sends the kitchen account to its own screen', async () => {
    await signInAs(app, 'Cook', 'kitchen');
    expect(await redirectOf(() => CashierPage())).toBe('/kds');
  });

  it('shows the toolbar the legacy page showed to each role', async () => {
    const labels = {
      admin: ['Manual order', 'Menu manager', 'Waitress orders: off', 'Kitchen screen', 'Download CSV', 'Daily reports', 'Payment receipts', 'Kitchen report', 'Staff and access', 'No-receipt names', 'Backups', 'Master reset'],
      cashier: ['Manual order', 'Kitchen screen', 'Daily reports'],
      waitress: [] as string[],
    };
    const adminOnly = ['Menu manager', 'Waitress orders', 'Download CSV', 'Payment receipts', 'Kitchen report', 'Staff and access', 'No-receipt names', 'Backups', 'Master reset'];
    for (const role of ['admin', 'cashier', 'waitress'] as const) {
      resetRequest();
      await signInAs(app, `User ${role}`, role);
      const plain = text(await html(await CashierPage()));
      expect(plain, role).toContain('Origin command center');
      expect(plain).toContain('Activate notifications');
      for (const label of labels[role]) expect(plain, `${role}: ${label}`).toContain(label);
      if (role !== 'admin') for (const label of adminOnly) expect(plain, `${role} must not see ${label}`).not.toContain(label);
    }
  });

  it('a waitress sees no manual order button and no kitchen or report buttons while waitress orders are off', async () => {
    await signInAs(app, 'Netsi', 'waitress');
    const plain = text(await html(await CashierPage()));
    for (const label of ['Manual order', 'Kitchen screen', 'Daily reports', 'Download CSV']) expect(plain).not.toContain(label);
    expect(plain).toContain('Waitress, my orders');
  });

  it('names the signed-in person and role in the header', async () => {
    await signInAs(app, 'Elias', 'cashier');
    expect(text(await html(await CashierPage()))).toContain('Elias (Cashier)');
  });

  it('shows the state of the live stream in the header, not a fixed "live"', async () => {
    await signInAs(app, 'Elias', 'cashier');
    const plain = text(await html(await CashierPage()));
    expect(plain).toContain('Connecting'); // nothing has connected while the server renders
    expect(plain).not.toContain('System live');
  });
});

const order = (extra: Partial<ApiOrder> = {}): ApiOrder => ({
  id: 5,
  table_no: '12',
  created_at: '2026-12-21T08:00:00.000Z',
  age_seconds: 0,
  source: 'manual',
  waiter_name: 'Netsi',
  needs_receipt: true,
  receipt_sent_at: null,
  receipt_sent_by: null,
  receipts: [],
  total_cents: 2 * 45050 + 5000,
  items: [
    { id: 1, item_name: 'Fried Rice', price_cents: 45050, quantity: 2, kds_status: 'ready' },
    { id: 2, item_name: 'Cola <b>', price_cents: 5000, quantity: 1, kds_status: 'none' },
  ],
  ...extra,
});
const card = (o: ApiOrder, props: Partial<OrderCardProps> = {}) =>
  renderToStaticMarkup(
    <OrderCard order={o} role="cashier" secondsLeft={0} waitressManual={false} onAddItem={() => undefined} onOpenPayment={() => undefined} onReject={() => undefined} onRemoveItem={() => undefined} onReduceItem={() => undefined} {...props} />,
  );

describe('an order card', () => {
  it('shows the table, waitress, manual tag, time, lines and the server total', () => {
    const plain = text(card(order()));
    expect(plain).toContain('Table 12');
    expect(plain).toContain('Netsi');
    expect(plain).toContain('Manual');
    expect(plain).toContain('Sent at 11:00');
    expect(plain).toContain('2x Fried Rice');
    expect(plain).toContain('901 Br');
    expect(plain).toContain('Total: 951 Br');
    expect(card(order())).toContain('Cola &lt;b&gt;');
    expect(card(order())).not.toContain('<b>');
  });

  it('says the kitchen is finished when every kitchen dish is ready, and how far it is otherwise', () => {
    expect(text(card(order()))).toContain('Kitchen finished. You can press Complete.');
    const cooking = order({ items: [{ id: 1, item_name: 'Rice', price_cents: 100, quantity: 1, kds_status: 'ready' }, { id: 2, item_name: 'Steak', price_cents: 100, quantity: 1, kds_status: 'pending' }] });
    expect(text(card(cooking))).toContain('In the kitchen: 1 of 2 ready');
  });

  it('a cashier sees the countdown, then the locked label, and the remove cross only inside the window', () => {
    const open = card(order(), { secondsLeft: 125 });
    expect(text(open)).toContain('Reject order (2:05)');
    expect(open).toContain('aria-label="Remove Fried Rice"');
    expect(open).not.toContain('Reduce Fried Rice');
    const locked = card(order(), { secondsLeft: 0 });
    expect(text(locked)).toContain('Reject locked: needs Super Admin PIN');
    expect(locked).not.toContain('aria-label="Remove');
  });

  it('the Super Admin can always reject, remove and reduce', () => {
    const markup = card(order(), { role: 'admin', secondsLeft: 0 });
    expect(text(markup)).toContain('Reject order');
    expect(markup).toContain('aria-label="Remove Fried Rice"');
    expect(markup).toContain('aria-label="Reduce Fried Rice by one"');
  });

  it('a waitress has no reject, no remove, and only a Send receipt button; Add item only when waitress orders are on', () => {
    const w = card(order(), { role: 'waitress' });
    expect(text(w)).toContain('Send receipt');
    expect(text(w)).not.toContain('Reject');
    expect(text(w)).not.toContain('Complete');
    expect(text(w)).not.toContain('Add item');
    expect(w).not.toContain('aria-label="Remove');
    expect(text(card(order(), { role: 'waitress', waitressManual: true }))).toContain('Add item');
    expect(text(card(order({ receipt_sent_at: '2026-12-21T08:05:00Z', receipts: [{ id: 1, method: 'CBE' }] }), { role: 'waitress' }))).toContain('Change receipt');
  });

  it('a waitress does not see the waitress tag or a receipt button on an exempt table', () => {
    const plain = text(card(order({ needs_receipt: false }), { role: 'waitress' }));
    expect(plain).not.toContain('Netsi');
    expect(plain).toContain('No payment receipt needed for this order');
    expect(plain).not.toContain('Send receipt');
  });

  it('shows who sent the receipt, and the methods, to a cashier', () => {
    const plain = text(card(order({ receipt_sent_at: '2026-12-21T08:05:00Z', receipt_sent_by: 'Netsi', receipts: [{ id: 1, method: 'CBE' }, { id: 2, method: 'Telebirr' }] })));
    expect(plain).toContain('Receipt received from Netsi (CBE + Telebirr)');
  });
});

describe('request pills', () => {
  it('names the type and the table in words, with a clear button each', () => {
    const markup = renderToStaticMarkup(<RequestPills requests={[{ id: 1, type: 'Call Waiter', table_no: '7' }, { id: 2, type: 'The Bill', table_no: '9' }]} onClear={() => undefined} />);
    expect(text(markup)).toContain('Call Waiter - table 7');
    expect(text(markup)).toContain('The Bill - table 9');
    expect(markup).toContain('aria-label="Clear The Bill for table 9"');
    expect(renderToStaticMarkup(<RequestPills requests={[]} onClear={() => undefined} />)).toBe('');
  });
});

describe('the menu browser', () => {
  const item = (id: number, name: string, category: string, inStock = true): ApiMenuItem => ({ id, name, price_cents: id * 1000, category, description: '', image: null, in_stock: inStock, show_public: true, kds_enabled: true, kds_color: null, category_sends_to_kitchen: true });
  const menu = {
    items: [item(1, "Chef's Rice", 'Chaofan'), item(2, 'Cola', 'Drinks'), item(3, 'Gone', 'Chaofan', false)],
    categories: [{ name: 'Chaofan', sort_order: 0, sends_to_kitchen: true }, { name: 'Drinks', sort_order: 1, sends_to_kitchen: false }],
  };

  it('lists in-stock items by category with their price, and the custom lines from the setting', () => {
    const markup = renderToStaticMarkup(
      <OrderBuilder menu={menu} customItems={[{ name: 'Foil Paper', price_cents: 4000 }]} cart={[]} onChange={() => undefined} totalLabel="Total">
        <button>Submit</button>
      </OrderBuilder>,
    );
    const plain = text(markup);
    expect(plain.indexOf('Chaofan')).toBeLessThan(plain.indexOf('Drinks'));
    expect(plain).toContain("Chef's Rice");
    expect(plain).toContain('10 Br');
    expect(plain).not.toContain('Gone');
    expect(plain).toContain('Foil Paper');
    expect(plain).toContain('40 Br');
    expect(plain).toContain('No items added yet.');
  });

  it('shows how many of a dish are in the cart, with a line total and a total', () => {
    const cart = addToCart(addToCart([], { id: 1, name: "Chef's Rice", price_cents: 1000 }), { id: 1, name: "Chef's Rice", price_cents: 1000 });
    const markup = renderToStaticMarkup(
      <OrderBuilder menu={menu} customItems={[]} cart={cart} onChange={() => undefined} totalLabel="Total to add">
        <button>Add</button>
      </OrderBuilder>,
    );
    const plain = text(markup);
    expect(plain).toContain('2x added');
    expect(plain).toContain('2x Chef');
    expect(plain).toContain('Total to add: 20 Br');
    expect(markup).toContain('aria-label="One less Chef&#x27;s Rice"');
  });
});

describe('names with an apostrophe or markup (A14)', () => {
  it('draws a menu tile for "Chef\'s Rice" with the id in a data attribute and no inline script', () => {
    const markup = renderToStaticMarkup(
      <OrderBuilder
        menu={{ items: [{ id: 4, name: "Chef's <i>Rice</i>", price_cents: 25000, category: "Chef's", description: '', image: null, in_stock: true, show_public: true, kds_enabled: true, kds_color: null, category_sends_to_kitchen: true }], categories: [] }}
        customItems={[]}
        cart={[]}
        onChange={() => undefined}
        totalLabel="Total"
      >
        <span />
      </OrderBuilder>,
    );
    expect(markup).toContain('data-menu-id="4"');
    expect(markup).toContain('Chef&#x27;s &lt;i&gt;Rice&lt;/i&gt;');
    expect(markup).not.toMatch(/onclick=/);
    expect(markup).not.toContain('<i>Rice');
  });
});
