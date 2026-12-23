/** The menu browser: in-stock items by category, in the configured category order (PORT_PLAN.md 20.4 C32). */
import type { ApiMenuCategory, ApiMenuItem } from '../api/types';

export interface MenuGroup {
  category: string;
  items: ApiMenuItem[];
}

/** A category that has no row sorts after every listed one, by name. */
export function groupMenu(items: readonly ApiMenuItem[], categories: readonly ApiMenuCategory[]): MenuGroup[] {
  const order = new Map(categories.map((c, i) => [c.name, i]));
  const groups = new Map<string, ApiMenuItem[]>();
  for (const item of items) {
    if (!item.in_stock) continue;
    const list = groups.get(item.category) ?? [];
    list.push(item);
    groups.set(item.category, list);
  }
  return [...groups.entries()]
    .map(([category, list]) => ({ category, items: list }))
    .sort((a, b) => {
      const ra = order.get(a.category) ?? Number.MAX_SAFE_INTEGER;
      const rb = order.get(b.category) ?? Number.MAX_SAFE_INTEGER;
      return ra !== rb ? ra - rb : a.category.localeCompare(b.category);
    });
}
