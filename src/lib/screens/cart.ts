/** The cart of the manual order and add-item dialogs (PORT_PLAN.md 20.4 C33). Immutable; money is integer cents. */
import type { CartLineInput } from '../api/types';

export interface CartLine {
  /** `menu:<id>` or `custom:<lowercase name>`: the same dish added twice is one line. */
  key: string;
  menu_item_id: number | null;
  name: string;
  price_cents: number;
  quantity: number;
}

export type Cart = readonly CartLine[];

export const menuKey = (id: number): string => `menu:${id}`;
export const customKey = (name: string): string => `custom:${name.trim().toLowerCase()}`;

function bump(cart: Cart, key: string, by: number, make: () => CartLine): CartLine[] {
  const found = cart.some((l) => l.key === key);
  return found ? cart.map((l) => (l.key === key ? { ...l, quantity: l.quantity + by } : l)) : [...cart, make()];
}

export function addMenuItem(cart: Cart, item: { id: number; name: string; price_cents: number }): Cart {
  const key = menuKey(item.id);
  return bump(cart, key, 1, () => ({ key, menu_item_id: item.id, name: item.name, price_cents: item.price_cents, quantity: 1 }));
}

export function addCustomItem(cart: Cart, name: string, priceCents: number, quantity = 1): Cart {
  const key = customKey(name);
  return bump(cart, key, quantity, () => ({ key, menu_item_id: null, name: name.trim(), price_cents: priceCents, quantity }));
}

/** One less; the line goes when it reaches 0. */
export function decrement(cart: Cart, key: string): Cart {
  return cart.flatMap((l) => (l.key !== key ? [l] : l.quantity <= 1 ? [] : [{ ...l, quantity: l.quantity - 1 }]));
}

export const removeLine = (cart: Cart, key: string): Cart => cart.filter((l) => l.key !== key);

export const cartTotalCents = (cart: Cart): number => cart.reduce((sum, l) => sum + l.price_cents * l.quantity, 0);

export const quantityOf = (cart: Cart, key: string): number => cart.find((l) => l.key === key)?.quantity ?? 0;

/** What goes to the server: the line, never a price (A4). */
export function toRequestLines(cart: Cart): CartLineInput[] {
  return cart.map((l) => (l.menu_item_id === null ? { menu_item_id: null, name: l.name, quantity: l.quantity } : { menu_item_id: l.menu_item_id, quantity: l.quantity }));
}
