/** The public menu and the business profile shown in its footer (PORT_PLAN.md 18.1, `index.html`). */
import { asc, eq, and, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Executor } from './tx';
import { menuCategories, menuItems } from '../../db/schema';
import { DEFAULT_SETTINGS } from '../import/defaults';
import { getSetting } from './settings';

export interface PublicMenuItem {
  id: number;
  name: string;
  priceCents: number;
  description: string;
  /** The photo URL, only for an item that has a photo. */
  imageUrl: string | null;
}

export interface PublicMenuCategory {
  name: string;
  items: PublicMenuItem[];
}

/**
 * What a guest may see: items that are shown publicly and in stock, not deleted, grouped by category in the order the
 * staff set, then by item order. A category with nothing to show is left out. The photo link uses the file name as `v`,
 * so a new photo changes the URL and browsers can keep the old one for good.
 */
export async function listPublicMenu(db: Executor): Promise<PublicMenuCategory[]> {
  const rows = await db
    .select({ item: menuItems, categorySort: menuCategories.sortOrder })
    .from(menuItems)
    .leftJoin(menuCategories, eq(menuCategories.name, menuItems.category))
    .where(and(isNull(menuItems.deletedAt), eq(menuItems.showPublic, true), eq(menuItems.inStock, true)))
    .orderBy(sql`${menuCategories.sortOrder} ASC NULLS FIRST`, asc(menuItems.category), asc(menuItems.sortOrder), asc(menuItems.id));
  const groups = new Map<string, PublicMenuItem[]>();
  for (const { item } of rows) {
    const list = groups.get(item.category) ?? [];
    list.push({
      id: item.id,
      name: item.name,
      priceCents: item.priceCents,
      description: item.description,
      imageUrl: item.image ? `/api/menu_image.php?id=${item.id}&v=${encodeURIComponent(item.image)}` : null,
    });
    groups.set(item.category, list);
  }
  return [...groups].map(([name, items]) => ({ name, items }));
}

export interface BusinessProfile {
  name: string;
  city: string;
  phones: string[];
  tiktok: string | null;
  instagram: string | null;
}

const profileSchema = z.object({
  name: z.string().min(1).max(100).catch('Origin Restaurant'),
  city: z.string().max(100).catch('Addis Ababa'),
  phones: z.array(z.string().regex(/^\+?[0-9]{7,15}$/)).max(5).catch([]),
  tiktok: z.url({ protocol: /^https?$/ }).nullable().catch(null),
  instagram: z.url({ protocol: /^https?$/ }).nullable().catch(null),
});

/**
 * The `business_profile` setting (name, city, phone numbers, social links), with the legacy values as the fallback.
 * A link is shown only when it is an http(s) address, so a bad setting can never put a `javascript:` link on the page.
 */
export async function businessProfile(db: Executor): Promise<BusinessProfile> {
  const fallback = DEFAULT_SETTINGS.business_profile as Record<string, unknown>;
  let raw: unknown = fallback;
  const stored = await getSetting(db, 'business_profile');
  if (stored) {
    try {
      raw = JSON.parse(stored);
    } catch {
      raw = fallback;
    }
  }
  const parsed = profileSchema.safeParse(raw && typeof raw === 'object' ? raw : fallback);
  return parsed.success ? parsed.data : profileSchema.parse(fallback);
}

/** `+251911778063` as `+251 911 778063`, the way the legacy footer wrote it. Other shapes are returned as they are. */
export function formatPhone(phone: string): string {
  const m = /^\+(251)(\d{3})(\d{6})$/.exec(phone);
  return m ? `+${m[1]} ${m[2]} ${m[3]}` : phone;
}
