import { eq } from 'drizzle-orm';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { menuCategories, menuItems } from '../../src/db/schema';
import { callLegacyForm, callLegacy, callLegacyRaw, createTestApp, T0, type TestApp } from '../helpers/app';
import { addAndLogin, get, GIF, JPEG, PNG, post, WEBP, type Person } from '../helpers/people';
import { addCategory, addMenuItem } from '../helpers/seed';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, kitchen: Person;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier');
  netsi = await addAndLogin(app, 'netsi', 'waitress');
  kitchen = await addAndLogin(app, 'kitchen', 'kitchen');
  await addCategory(app, 'Chaofan', 0, true);
  await addCategory(app, 'Drinks', 1, false);
});
afterEach(() => app.cleanup());

const item = async (id: number) => (await app.db.select().from(menuItems).where(eq(menuItems.id, id)))[0]!;
const menuDir = () => path.join(app.config.storageDir, 'menu');
const menuFiles = () => (existsSync(menuDir()) ? readdirSync(menuDir()) : []);

function save(who: Person | null, fields: Record<string, string | Buffer | null>, fileName = 'photo.jpg') {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === null) continue;
    if (typeof v === 'string') form.set(k, v);
    else form.set(k, new Blob([new Uint8Array(v)]), fileName);
  }
  return callLegacyForm('save_menu_item', form, { cookie: who?.cookie ?? null });
}
const base = { name: 'Chef Special', price: '250.5', category: 'Chaofan', description: 'Spicy', show_public: '1' };

describe.each(['toggle_stock', 'toggle_public'])('%s', (endpoint) => {
  const column = endpoint === 'toggle_stock' ? 'inStock' : 'showPublic';
  const key = endpoint === 'toggle_stock' ? 'in_stock' : 'show_public';

  it('flips the value for admin and cashier, both ways', async () => {
    const id = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
    expect((await item(id))[column]).toBe(true);
    expect((await post(endpoint, admin, { id })).body).toEqual({ ok: true, [key]: 0 });
    expect((await item(id))[column]).toBe(false);
    expect((await post(endpoint, cashier, { id })).body).toEqual({ ok: true, [key]: 1 });
    expect((await item(id))[column]).toBe(true);
  });

  it('is refused to a waitress and the kitchen, and needs a session', async () => {
    const id = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
    expect((await post(endpoint, netsi, { id })).body.error).toBe('not_allowed');
    expect((await post(endpoint, kitchen, { id })).body.error).toBe('not_allowed');
    expect((await post(endpoint, null, { id })).body.error).toBe('not_authenticated');
    expect((await item(id))[column]).toBe(true);
  });

  it('answers not_found for an unknown or deleted item and invalid_request for a bad id', async () => {
    const gone = await addMenuItem(app, { name: 'Gone', category: 'Chaofan', deletedAt: T0.toISOString() });
    expect(await post(endpoint, admin, { id: gone })).toMatchObject({ status: 404, body: { error: 'not_found' } });
    expect((await post(endpoint, admin, { id: 9999 })).body.error).toBe('not_found');
    expect((await post(endpoint, admin, { id: 'abc' })).body.error).toBe('invalid_request');
  });
});

describe('kds_menu_settings', () => {
  it('sets the colour, in lower case', async () => {
    const id = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
    expect((await post('kds_menu_settings', cashier, { id, color: '#FF8800' })).body).toEqual({ ok: true });
    expect((await item(id)).kdsColor).toBe('#ff8800');
  });

  it.each(['red', '#fff', '#gggggg', '#ff88001', 'ff8800', ''])('refuses the colour %j with bad_color', async (color) => {
    const id = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
    expect((await post('kds_menu_settings', admin, { id, color })).body.error).toBe('bad_color');
    expect((await item(id)).kdsColor).toBeNull();
  });

  it('switches the kitchen flag on and off', async () => {
    const id = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
    expect((await post('kds_menu_settings', admin, { id, enabled: true })).body.ok).toBe(true);
    expect((await item(id)).kdsEnabled).toBe(true);
    expect((await post('kds_menu_settings', admin, { id, enabled: 0 })).body.ok).toBe(true);
    expect((await item(id)).kdsEnabled).toBe(false);
  });

  it('needs a colour or a flag, an existing item and a staff role that manages the menu', async () => {
    const id = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
    expect((await post('kds_menu_settings', admin, { id })).body.error).toBe('invalid_request');
    expect((await post('kds_menu_settings', admin, { id: 9999, enabled: true })).body.error).toBe('not_found');
    expect((await post('kds_menu_settings', netsi, { id, enabled: true })).body.error).toBe('not_allowed');
    expect((await post('kds_menu_settings', kitchen, { id, enabled: true })).body.error).toBe('not_allowed');
  });
});

describe('save_menu_item', () => {
  it('creates an item, in a new category that sends to the kitchen, and shows it in get_menu', async () => {
    const res = await save(cashier, { ...base, category: 'Grill' });
    expect(res.body).toEqual({ ok: true, id: expect.any(Number) });
    const row = await item(res.body.id as number);
    expect(row).toMatchObject({ name: 'Chef Special', priceCents: 25050, category: 'Grill', description: 'Spicy', showPublic: true, image: null, kdsEnabled: true, inStock: true });
    expect((await app.db.select().from(menuCategories).where(eq(menuCategories.name, 'Grill')).orderBy(menuCategories.id))[0]).toMatchObject({ sendsToKitchen: true, sortOrder: 2 });
    const menu = await get('get_menu', admin);
    expect((menu.body.items as { name: string; price: number }[]).find((i) => i.name === 'Chef Special')).toMatchObject({ price: 250.5, category: 'Grill', image: null });
  });

  it.each(['Hot Drinks', 'Beverage corner', 'soft DRINK'])('does not send the new category %j to the kitchen', async (category) => {
    const res = await save(admin, { ...base, category });
    expect((await app.db.select().from(menuCategories).where(eq(menuCategories.name, category)).orderBy(menuCategories.id))[0]!.sendsToKitchen).toBe(false);
    expect((await item(res.body.id as number)).kdsEnabled).toBe(false);
  });

  it('reuses an existing category, whatever the case', async () => {
    const res = await save(admin, { ...base, category: ' chaofan ' });
    expect((await item(res.body.id as number)).category).toBe('Chaofan');
    expect(await app.db.select().from(menuCategories).orderBy(menuCategories.id)).toHaveLength(2);
  });

  it('edits an item and keeps its photo and kitchen settings when no new photo is sent', async () => {
    const created = await save(admin, base, 'a.jpg').then(() => save(admin, { ...base, name: 'With photo', image: JPEG }));
    const id = created.body.id as number;
    await app.db.update(menuItems).set({ kdsColor: '#112233', inStock: false }).where(eq(menuItems.id, id));
    const photo = (await item(id)).image;
    expect((await save(cashier, { ...base, id: String(id), name: 'Renamed', price: '300', show_public: '0' })).body).toEqual({ ok: true, id });
    expect(await item(id)).toMatchObject({ name: 'Renamed', priceCents: 30000, showPublic: false, image: photo, kdsColor: '#112233', inStock: false });
    expect(menuFiles()).toEqual([photo]);
  });

  it('answers missing_fields for a blank name or category, or a missing, negative or non-numeric price', async () => {
    for (const bad of [{ name: '  ' }, { category: '' }, { price: '' }, { price: '-1' }, { price: 'abc' }, { name: null }, { price: null }]) {
      const res = await save(admin, { ...base, ...bad });
      expect(res).toMatchObject({ status: 400, body: { ok: false, error: 'missing_fields' } });
    }
    expect(await app.db.select().from(menuItems).orderBy(menuItems.id)).toHaveLength(0);
  });

  it('allows a price of 0 and refuses an over-long name or a huge price', async () => {
    expect((await save(admin, { ...base, price: '0' })).body.ok).toBe(true);
    expect((await save(admin, { ...base, name: 'x'.repeat(101) })).body.error).toBe('invalid_request');
    expect((await save(admin, { ...base, price: '99999999' })).body.error).toBe('invalid_request');
  });

  it('answers not_found for an edit of an unknown or deleted item, and invalid_request for a bad id', async () => {
    const gone = await addMenuItem(app, { name: 'Gone', category: 'Chaofan', deletedAt: T0.toISOString() });
    expect((await save(admin, { ...base, id: String(gone) })).body.error).toBe('not_found');
    expect((await save(admin, { ...base, id: '9999' })).body.error).toBe('not_found');
    expect((await save(admin, { ...base, id: 'abc' })).body.error).toBe('invalid_request');
  });

  it('is for admin and cashier only', async () => {
    expect((await save(netsi, base)).body.error).toBe('not_allowed');
    expect((await save(kitchen, base)).body.error).toBe('not_allowed');
    expect((await save(null, base)).body.error).toBe('not_authenticated');
  });

  describe('photo', () => {
    it('is stored as item_<16 hex>.<ext> and linked from get_menu', async () => {
      const res = await save(cashier, { ...base, image: PNG }, 'whatever.txt');
      const id = res.body.id as number;
      const file = (await item(id)).image!;
      expect(file).toMatch(/^item_[0-9a-f]{16}\.png$/);
      expect(readFileSync(path.join(menuDir(), file)).equals(PNG)).toBe(true);
      const menu = await get('get_menu', cashier);
      expect((menu.body.items as { id: number; image: string }[]).find((i) => i.id === id)!.image).toBe(`api/menu_image.php?id=${id}&v=${file}`);
    });

    it.each([[JPEG, '.jpg'], [PNG, '.png'], [WEBP, '.webp'], [GIF, '.gif']])('accepts image %#', async (bytes, ext) => {
      const res = await save(admin, { ...base, image: bytes });
      expect(path.extname((await item(res.body.id as number)).image!)).toBe(ext);
    });

    it('answers bad_image_type for anything else, and saves nothing', async () => {
      for (const bytes of [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from('GIF90a....'), Buffer.from('MZ')]) {
        expect((await save(admin, { ...base, image: bytes }, 'a.png')).body.error).toBe('bad_image_type');
      }
      expect(await app.db.select().from(menuItems).orderBy(menuItems.id)).toHaveLength(0);
      expect(menuFiles()).toEqual([]);
    });

    it('answers image_too_large above 8 MB', async () => {
      const big = Buffer.concat([JPEG, Buffer.alloc(8 * 1024 * 1024 + 1 - JPEG.length)]);
      expect((await save(admin, { ...base, image: big })).body.error).toBe('image_too_large');
      expect(menuFiles()).toEqual([]);
    });

    it('answers upload_dir_unwritable when the storage folder cannot be created', async () => {
      const blocker = path.join(app.config.storageDir, '..', 'blocker');
      writeFileSync(blocker, 'x');
      app.config.storageDir = blocker;
      expect((await save(admin, { ...base, image: JPEG })).body.error).toBe('upload_dir_unwritable');
      expect(await app.db.select().from(menuItems).orderBy(menuItems.id)).toHaveLength(0);
    });

    it('removes a new photo again when the save itself is refused', async () => {
      expect((await save(admin, { ...base, id: '9999', image: JPEG })).body.error).toBe('not_found');
      expect(menuFiles()).toEqual([]);
    });

    it('replaces the old photo and deletes its file', async () => {
      const id = (await save(admin, { ...base, image: JPEG })).body.id as number;
      const old = (await item(id)).image!;
      expect((await save(admin, { ...base, id: String(id), image: PNG })).body.ok).toBe(true);
      expect((await item(id)).image).not.toBe(old);
      expect(menuFiles()).toEqual([(await item(id)).image]);
    });
  });
});

describe('delete_menu_item', () => {
  it('soft-deletes, so the row and its history stay', async () => {
    const id = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
    expect((await post('delete_menu_item', cashier, { id })).body).toEqual({ ok: true });
    expect((await item(id)).deletedAt).toBe(T0.toISOString());
    expect((await get('get_menu', admin)).body.items).toEqual([]);
    expect((await post('delete_menu_item', admin, { id })).body.error).toBe('not_found');
  });

  it('is for admin and cashier only', async () => {
    const id = await addMenuItem(app, { name: 'Rice', category: 'Chaofan' });
    expect((await post('delete_menu_item', netsi, { id })).body.error).toBe('not_allowed');
    expect((await post('delete_menu_item', kitchen, { id })).body.error).toBe('not_allowed');
    expect((await post('delete_menu_item', null, { id })).body.error).toBe('not_authenticated');
    expect((await post('delete_menu_item', admin, { id: 'x' })).body.error).toBe('invalid_request');
  });
});

describe('menu_image', () => {
  const fetchImage = (query: string, who: Person | null = null) => callLegacyRaw('menu_image', { method: 'GET', query, cookie: who?.cookie ?? null });

  it('is public: it streams the photo with no login, and caches it for a year', async () => {
    const id = (await save(admin, { ...base, image: JPEG })).body.id as number;
    const res = await fetchImage(`id=${id}&v=${(await item(id)).image}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/jpeg');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('content-length')).toBe(String(JPEG.length));
    expect(Buffer.from(await res.arrayBuffer()).equals(JPEG)).toBe(true);
  });

  it('answers 404 for an item with no photo, an unknown or deleted item, a missing file and a bad id', async () => {
    const plain = await addMenuItem(app, { name: 'Plain', category: 'Chaofan' });
    const lost = await addMenuItem(app, { name: 'Lost', category: 'Chaofan', image: 'item_0000000000000000.jpg' });
    const deleted = (await save(admin, { ...base, image: PNG })).body.id as number;
    await post('delete_menu_item', admin, { id: deleted });
    for (const q of [`id=${plain}`, `id=${lost}`, `id=${deleted}`, 'id=9999', 'id=abc', '']) {
      const res = await fetchImage(q);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ ok: false, error: 'not_found' });
    }
  });

  it('finds the file through the database row only, never through the request', async () => {
    mkdirSync(menuDir(), { recursive: true });
    writeFileSync(path.join(app.config.storageDir, 'secret.jpg'), JPEG);
    const evil = await addMenuItem(app, { name: 'Evil', category: 'Chaofan', image: '../secret.jpg' });
    expect((await fetchImage(`id=${evil}&v=../secret.jpg`)).status).toBe(404);
    const id = (await save(admin, { ...base, image: JPEG })).body.id as number;
    // Whatever `v` says, the stored file is served.
    expect((await fetchImage(`id=${id}&v=../../etc/passwd`)).status).toBe(200);
  });

  it('refuses other methods', async () => {
    expect((await callLegacy('menu_image', { method: 'POST', body: {} })).status).toBe(405);
  });
});
