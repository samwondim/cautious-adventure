/** Menu management: stock and public flags, kitchen settings, create, edit and soft-delete. */
import { writeTransaction } from '../../db/client';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { menuCategories, menuItems } from '../../db/schema';
import type { AppContext } from '../context';
import { DomainError } from './errors';
import { IMAGE_CONTENT_TYPES, SAFE_FILE_NAME, randomHex, readImageUpload, removeStoredFile, storeFile, type ImageExt } from './images';
import { birrToCents } from './money';
import { isDrinkCategory } from '../import/defaults';

const MENU_IMAGE_TYPES = ['jpg', 'png', 'webp', 'gif'] as const;
export const NAME_MAX = 100;
export const CATEGORY_MAX = 50;
export const DESCRIPTION_MAX = 500;
export const PRICE_MAX_CENTS = 100_000_000; // 1,000,000 Br

export const menuDir = (app: AppContext): string => path.resolve(/* turbopackIgnore: true */ app.config.storageDir, 'menu');

/** The URL the legacy pages use for an item's photo. `v` changes with every new photo, so browsers can cache it for good. */
export const menuImageUrl = (id: number, file: string | null): string | null =>
  file ? `api/menu_image.php?id=${id}&v=${encodeURIComponent(file)}` : null;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

async function liveItem(app: AppContext, id: number) {
  const item = (await app.db.select().from(menuItems).where(and(eq(menuItems.id, id), isNull(menuItems.deletedAt))))[0];
  if (!item) throw new DomainError('not_found');
  return item;
}

export async function toggleStock(app: AppContext, id: number): Promise<{ in_stock: 0 | 1 }> {
  return await writeTransaction(app.db, async (tx) => {
    const item = (await tx.select().from(menuItems).where(and(eq(menuItems.id, id), isNull(menuItems.deletedAt))))[0];
    if (!item) throw new DomainError('not_found');
    await tx.update(menuItems).set({ inStock: !item.inStock }).where(eq(menuItems.id, id));
    return { in_stock: item.inStock ? 0 : 1 };
  });
}

export async function togglePublic(app: AppContext, id: number): Promise<{ show_public: 0 | 1 }> {
  return await writeTransaction(app.db, async (tx) => {
    const item = (await tx.select().from(menuItems).where(and(eq(menuItems.id, id), isNull(menuItems.deletedAt))))[0];
    if (!item) throw new DomainError('not_found');
    await tx.update(menuItems).set({ showPublic: !item.showPublic }).where(eq(menuItems.id, id));
    return { show_public: item.showPublic ? 0 : 1 };
  });
}

export async function setKdsSettings(app: AppContext, id: number, change: { color?: string; enabled?: boolean }): Promise<void> {
  if (change.color !== undefined && !HEX_COLOR.test(change.color)) throw new DomainError('bad_color');
  await liveItem(app, id);
  const set: Partial<typeof menuItems.$inferInsert> = {};
  if (change.color !== undefined) set.kdsColor = change.color.toLowerCase();
  if (change.enabled !== undefined) set.kdsEnabled = change.enabled;
  await app.db.update(menuItems).set(set).where(eq(menuItems.id, id));
}

export interface SaveMenuItemInput {
  id: number | null;
  name: string;
  price: unknown;
  category: string;
  description: string;
  showPublic: boolean;
  image: FormDataEntryValue | null;
}

export async function saveMenuItem(app: AppContext, input: SaveMenuItemInput): Promise<{ id: number }> {
  const name = input.name.trim();
  const category = input.category.trim();
  const description = input.description.trim();
  const priceCents = birrToCents(input.price);
  if (!name || !category || priceCents === null || priceCents < 0) throw new DomainError('missing_fields');
  if (name.length > NAME_MAX || category.length > CATEGORY_MAX || description.length > DESCRIPTION_MAX || priceCents > PRICE_MAX_CENTS) {
    throw new DomainError('invalid_request');
  }
  if (input.id !== null) await liveItem(app, input.id);

  const upload = await readImageUpload(input.image, MENU_IMAGE_TYPES);
  let newFile: string | null = null;
  const dir = menuDir(app);
  if (upload) {
    newFile = `item_${randomHex(8)}.${upload.ext}`;
    await storeFile(dir, newFile, upload.bytes);
  }

  let oldFile: string | null = null;
  try {
    const result = await writeTransaction(app.db, async (tx) => {
      // An existing category is matched ignoring case. A new one is created, and sends to the kitchen unless it looks like a drink.
      let cat = (await tx.select().from(menuCategories).where(sql`lower(${menuCategories.name}) = ${category.toLowerCase()}`).orderBy(menuCategories.id))[0];
      if (!cat) {
        const next = ((await tx.select({ m: sql<number>`coalesce(max(${menuCategories.sortOrder}), -1)` }).from(menuCategories))[0]?.m ?? -1) + 1;
        cat = (await tx.insert(menuCategories).values({ name: category, sortOrder: next, sendsToKitchen: !isDrinkCategory(category) }).returning())[0]!;
      }

      if (input.id !== null) {
        const current = (await tx.select().from(menuItems).where(and(eq(menuItems.id, input.id), isNull(menuItems.deletedAt))))[0];
        if (!current) throw new DomainError('not_found');
        oldFile = newFile ? current.image : null;
        await tx.update(menuItems)
          .set({ name, priceCents, category: cat.name, description, showPublic: input.showPublic, ...(newFile ? { image: newFile } : {}) })
          .where(eq(menuItems.id, input.id));
        return { id: input.id };
      }
      const nextSort = ((await tx.select({ m: sql<number>`coalesce(max(${menuItems.sortOrder}), 0)` }).from(menuItems))[0]?.m ?? 0) + 1;
      const row = (await tx
        .insert(menuItems)
        .values({
          name,
          priceCents,
          category: cat.name,
          description,
          showPublic: input.showPublic,
          image: newFile,
          sortOrder: nextSort,
          // A dish in a kitchen category goes to the kitchen screen from day one; the manager can switch it off.
          kdsEnabled: cat.sendsToKitchen,
          createdAt: app.now().toISOString(),
        })
        .returning({ id: menuItems.id }))[0]!;
      return { id: row.id };
    });
    if (oldFile) await removeStoredFile(dir, oldFile);
    return result;
  } catch (err) {
    await removeStoredFile(dir, newFile);
    throw err;
  }
}

/** Soft delete: past orders keep their link to the item. */
export async function deleteMenuItem(app: AppContext, id: number): Promise<void> {
  await liveItem(app, id);
  await app.db.update(menuItems).set({ deletedAt: app.now().toISOString() }).where(eq(menuItems.id, id));
}

export type MenuImage =
  | { ok: true; body: ReadableStream<Uint8Array>; contentType: string; size: number }
  | { ok: false; error: 'not_found' };

/** Open an item's photo. Found through the database row only; the request supplies just the id. */
export async function openMenuImage(app: AppContext, id: number): Promise<MenuImage> {
  const row = (await app.db.select({ image: menuItems.image }).from(menuItems).where(and(eq(menuItems.id, id), isNull(menuItems.deletedAt))))[0];
  const file = row?.image;
  if (!file || !SAFE_FILE_NAME.test(file)) return { ok: false, error: 'not_found' };
  const contentType = IMAGE_CONTENT_TYPES[path.extname(file).slice(1).toLowerCase() as ImageExt];
  if (!contentType) return { ok: false, error: 'not_found' };
  const full = path.join(menuDir(app), file);
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) return { ok: false, error: 'not_found' };
  return { ok: true, body: Readable.toWeb(createReadStream(full)) as ReadableStream<Uint8Array>, contentType, size: info.size };
}
