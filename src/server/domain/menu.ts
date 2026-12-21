import { asc, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { menuCategories, menuItems } from '../../db/schema';
import { menuImageUrl } from './menu-writes';
import { birr } from './time';

export interface MenuItemJson {
  id: number;
  name: string;
  price: number;
  category: string;
  description: string;
  image: string | null;
  in_stock: 0 | 1;
  show_public: 0 | 1;
  kds_enabled: 0 | 1;
  kds_color: string | null;
}

/** Menu items that are not soft-deleted, in category order, then item order, then id. */
export function listMenu(db: Db): MenuItemJson[] {
  const rows = db
    .select({ item: menuItems })
    .from(menuItems)
    .leftJoin(menuCategories, eq(menuCategories.name, menuItems.category))
    .where(isNull(menuItems.deletedAt))
    // A category missing from menu_categories sorts last.
    .orderBy(asc(sql`coalesce(${menuCategories.sortOrder}, 2147483647)`), asc(menuItems.sortOrder), asc(menuItems.id))
    .all();
  return rows.map(({ item }) => ({
    id: item.id,
    name: item.name,
    price: birr(item.priceCents),
    category: item.category,
    description: item.description,
    image: menuImageUrl(item.id, item.image),
    in_stock: item.inStock ? 1 : 0,
    show_public: item.showPublic ? 1 : 0,
    kds_enabled: item.kdsEnabled ? 1 : 0,
    kds_color: item.kdsColor,
  }));
}
