import { describe, expect, it } from 'vitest';
import { addCustomItem, addMenuItem, cartTotalCents, customKey, decrement, menuKey, quantityOf, removeLine, toRequestLines, type Cart } from '../../../src/lib/screens/cart';
import { groupMenu } from '../../../src/lib/screens/menu-groups';
import type { ApiMenuItem } from '../../../src/lib/api/types';

const rice = { id: 4, name: "Chef's Rice", price_cents: 45050 };

describe('cart', () => {
  it('adding the same dish twice makes one line of two, in cents', () => {
    let cart: Cart = [];
    cart = addMenuItem(cart, rice);
    cart = addMenuItem(cart, rice);
    expect(cart).toEqual([{ key: 'menu:4', menu_item_id: 4, name: "Chef's Rice", price_cents: 45050, quantity: 2 }]);
    expect(cartTotalCents(cart)).toBe(90100);
    expect(quantityOf(cart, menuKey(4))).toBe(2);
  });

  it('custom lines merge by name ignoring case and spaces', () => {
    const cart = addCustomItem(addCustomItem([], 'Foil Paper', 4000), ' foil paper ', 4000);
    expect(cart).toHaveLength(1);
    expect(cart[0]).toMatchObject({ key: customKey('Foil Paper'), menu_item_id: null, quantity: 2, name: 'Foil Paper' });
  });

  it('minus takes one off and removes the line at zero; the cross removes the whole line', () => {
    let cart = addMenuItem(addMenuItem(addCustomItem([], 'Take-away Bag', 3000), rice), rice);
    cart = decrement(cart, menuKey(4));
    expect(quantityOf(cart, menuKey(4))).toBe(1);
    cart = decrement(cart, menuKey(4));
    expect(cart.map((l) => l.key)).toEqual(['custom:take-away bag']);
    expect(removeLine(cart, 'custom:take-away bag')).toEqual([]);
    expect(decrement(cart, 'menu:999')).toEqual(cart);
  });

  it('the request carries ids, names and quantities, never a price', () => {
    const cart = addCustomItem(addMenuItem([], rice), 'Foil Paper', 4000, 2);
    expect(toRequestLines(cart)).toEqual([{ menu_item_id: 4, quantity: 1 }, { menu_item_id: null, name: 'Foil Paper', quantity: 2 }]);
    expect(JSON.stringify(toRequestLines(cart))).not.toContain('price');
  });
});

describe('menu groups', () => {
  const item = (id: number, category: string, inStock = true): ApiMenuItem => ({ id, name: `i${id}`, price_cents: 100, category, description: '', image: null, in_stock: inStock, show_public: true, kds_enabled: true, kds_color: null, category_sends_to_kitchen: true });

  it('lists in-stock items by the configured category order; unknown categories come last by name', () => {
    const groups = groupMenu(
      [item(1, 'Extras'), item(2, 'Zeta'), item(3, 'Chaofan'), item(4, 'Alpha'), item(5, 'Chaofan', false), item(6, 'Drinks')],
      [{ name: 'Chaofan', sort_order: 0, sends_to_kitchen: true }, { name: 'Drinks', sort_order: 1, sends_to_kitchen: false }, { name: 'Extras', sort_order: 2, sends_to_kitchen: true }],
    );
    expect(groups.map((g) => g.category)).toEqual(['Chaofan', 'Drinks', 'Extras', 'Alpha', 'Zeta']);
    expect(groups[0]!.items.map((i) => i.id)).toEqual([3]);
  });

  it('is empty when everything is out of stock', () => {
    expect(groupMenu([item(1, 'Chaofan', false)], [])).toEqual([]);
  });
});

import { CAMERA_CONSTRAINTS, listWords, scaledSize } from '../../../src/lib/screens/receipt-photo';

describe('receipt photo', () => {
  it('scales the long side down to 1280 and never scales up', () => {
    expect(scaledSize(4000, 3000)).toEqual({ width: 1280, height: 960 });
    expect(scaledSize(3000, 4000)).toEqual({ width: 960, height: 1280 });
    expect(scaledSize(800, 600)).toEqual({ width: 800, height: 600 });
  });

  it('asks for the back camera and no sound, with no gallery option', () => {
    expect(CAMERA_CONSTRAINTS.audio).toBe(false);
    expect(CAMERA_CONSTRAINTS.video.facingMode).toEqual({ ideal: 'environment' });
  });

  it('lists names in words', () => {
    expect(listWords(['CBE'])).toBe('CBE');
    expect(listWords(['Telebirr', 'CBE', 'Hiyaw'])).toBe('Telebirr, CBE or Hiyaw');
    expect(listWords([])).toBe('');
  });
});
