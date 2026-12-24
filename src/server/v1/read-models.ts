/** The read side of `/api/v1`: the legacy domain lists, reshaped to cents (PORT_PLAN.md 20.5). No rule lives here. */
import { asc } from 'drizzle-orm';
import type { ApiMenuCategory, ApiMenuItem, ConfigResponse, MenuResponse, OrdersResponse } from '../../lib/api/types';
import { menuCategories } from '../../db/schema';
import type { AppContext } from '../context';
import { listMenu } from '../domain/menu';
import { listPendingOrders, type Viewer } from '../domain/orders';
import { customItems, paymentMethods, rejectWindowSeconds } from '../domain/settings';
import { isDrinkCategory } from '../import/defaults';

/** The legacy JSON carries Birr numbers that are exact cents divided by 100, so this is exact. */
const cents = (birr: number): number => Math.round(birr * 100);

/** An image path the legacy handlers wrote relative to the page: make it absolute so it works from any route. */
const absolute = (path: string | null): string | null => (path === null ? null : path.startsWith('/') ? path : `/${path}`);

export async function ordersV1(app: AppContext, viewer: Viewer): Promise<OrdersResponse> {
  const { waitress_manual, orders } = await listPendingOrders(app, viewer);
  return {
    waitress_manual,
    orders: orders.map((o) => {
      const items = o.items.map((i) => ({ id: i.id, item_name: i.item_name, price_cents: cents(i.price), quantity: i.quantity, kds_status: i.kds_status as 'none' | 'pending' | 'ready' }));
      return { ...o, items, total_cents: items.reduce((sum, i) => sum + i.price_cents * i.quantity, 0) };
    }),
  };
}

export async function menuV1(app: AppContext): Promise<MenuResponse> {
  const categories: ApiMenuCategory[] = (await app.db
    .select()
    .from(menuCategories)
    .orderBy(asc(menuCategories.sortOrder), asc(menuCategories.name)))
    .map((c) => ({ name: c.name, sort_order: c.sortOrder, sends_to_kitchen: c.sendsToKitchen }));
  const byName = new Map(categories.map((c) => [c.name, c]));
  const items: ApiMenuItem[] = (await listMenu(app.db)).map((i) => ({
    id: i.id,
    name: i.name,
    price_cents: cents(i.price),
    category: i.category,
    description: i.description,
    image: absolute(i.image),
    in_stock: i.in_stock === 1,
    show_public: i.show_public === 1,
    kds_enabled: i.kds_enabled === 1,
    kds_color: i.kds_color,
    // A category with no row is judged by its name, as the legacy page did.
    category_sends_to_kitchen: byName.get(i.category)?.sends_to_kitchen ?? !isDrinkCategory(i.category),
  }));
  return { items, categories };
}

export async function configV1(app: AppContext): Promise<ConfigResponse> {
  return {
    payment_methods: (await paymentMethods(app.db)).map((m) => ({ name: m.name, needs_receipt: m.needsReceipt, icon: absolute(m.icon) })),
    custom_items: (await customItems(app.db)).map((c) => ({ name: c.name, price_cents: c.priceCents })),
    reject_window_seconds: await rejectWindowSeconds(app.db),
  };
}
