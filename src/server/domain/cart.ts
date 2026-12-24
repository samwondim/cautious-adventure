/**
 * Turn the lines a client sends into order lines the server trusts (A4).
 * The client's price and name are ignored: a menu line takes both from the
 * database, a custom line (Foil Paper, Take-away Bag) takes its price from the
 * `custom_items` setting.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { menuCategories, menuItems } from '../../db/schema';
import { DomainError } from './errors';
import { customItems } from './settings';
import type { Executor } from './tx';

export const MAX_LINE_QUANTITY = 99;

export interface CartLine {
  menuItemId: number | null;
  name: string;
  priceCents: number;
  quantity: number;
  kdsStatus: 'pending' | 'none';
}

interface RawLine {
  key: string;
  menuItemId: number | null;
  customName: string | null;
  quantity: number;
}

const asInteger = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isInteger(n) ? n : null;
};

/** Validate the shape of each line and merge duplicates. Anything malformed is `invalid_item`. */
function readLines(raw: unknown[]): RawLine[] {
  const merged = new Map<string, RawLine>();
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) throw new DomainError('invalid_item');
    const e = entry as Record<string, unknown>;
    const quantity = asInteger(e.quantity);
    if (quantity === null || quantity < 1 || quantity > MAX_LINE_QUANTITY) throw new DomainError('invalid_item');

    let line: RawLine;
    if (e.menu_item_id === null || e.menu_item_id === undefined) {
      if (typeof e.name !== 'string' || e.name.trim() === '') throw new DomainError('invalid_item');
      const customName = e.name.trim().replace(/\s+/g, ' ');
      line = { key: `custom:${customName.toLowerCase()}`, menuItemId: null, customName, quantity };
    } else {
      const id = asInteger(e.menu_item_id);
      if (id === null || id < 1) throw new DomainError('invalid_item');
      line = { key: `menu:${id}`, menuItemId: id, customName: null, quantity };
    }
    const existing = merged.get(line.key);
    if (existing) existing.quantity += quantity;
    else merged.set(line.key, line);
  }
  for (const line of merged.values()) if (line.quantity > MAX_LINE_QUANTITY) throw new DomainError('invalid_item');
  return [...merged.values()];
}

/**
 * Resolve client lines against the menu and the custom-item list.
 * `empty_cart` for no lines; `invalid_item` for an unknown, deleted or
 * out-of-stock menu item, a custom name that is not configured, or a bad quantity.
 */
export async function resolveCart(db: Executor, rawItems: unknown): Promise<CartLine[]> {
  if (!Array.isArray(rawItems) || rawItems.length === 0) throw new DomainError('empty_cart');
  const lines = readLines(rawItems);

  const ids = lines.flatMap((l) => (l.menuItemId === null ? [] : [l.menuItemId]));
  const menu = ids.length
    ? await db
        .select({ item: menuItems, sendsToKitchen: menuCategories.sendsToKitchen })
        .from(menuItems)
        .leftJoin(menuCategories, eq(menuCategories.name, menuItems.category))
        .where(and(inArray(menuItems.id, ids), isNull(menuItems.deletedAt)))
    : [];
  const byId = new Map(menu.map((m) => [m.item.id, m]));
  const custom = new Map((await customItems(db)).map((c) => [c.name.trim().replace(/\s+/g, ' ').toLowerCase(), c]));

  return lines.map((l): CartLine => {
    if (l.menuItemId !== null) {
      const found = byId.get(l.menuItemId);
      if (!found || !found.item.inStock) throw new DomainError('invalid_item');
      // A category that is missing from menu_categories cannot veto the item's own kitchen flag.
      const toKitchen = found.item.kdsEnabled && (found.sendsToKitchen ?? true);
      return { menuItemId: found.item.id, name: found.item.name, priceCents: found.item.priceCents, quantity: l.quantity, kdsStatus: toKitchen ? 'pending' : 'none' };
    }
    const c = custom.get(l.customName!.toLowerCase());
    if (!c) throw new DomainError('invalid_item');
    return { menuItemId: null, name: c.name, priceCents: c.priceCents, quantity: l.quantity, kdsStatus: 'none' };
  });
}
