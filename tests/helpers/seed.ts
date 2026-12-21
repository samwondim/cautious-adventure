/** Insert fixtures straight into a test database. Money is in cents; times are UTC ISO strings. */
import { menuCategories, menuItems, orderItems, orders, paymentReceipts, requests, settings } from '../../src/db/schema';
import type { TestApp } from './app';

export function setSetting(app: TestApp, key: string, value: string): void {
  app.db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value } }).run();
}

export function addCategory(app: TestApp, name: string, sortOrder: number, sendsToKitchen = true): void {
  app.db.insert(menuCategories).values({ name, sortOrder, sendsToKitchen }).run();
}

export function addMenuItem(
  app: TestApp,
  v: Partial<typeof menuItems.$inferInsert> & { name: string; category: string },
): number {
  return app.db
    .insert(menuItems)
    .values({ priceCents: 10000, ...v })
    .returning({ id: menuItems.id })
    .get().id;
}

export interface OrderSeed {
  table?: string;
  status?: 'pending' | 'completed' | 'cancelled';
  waiterId?: number | null;
  waiterName?: string | null;
  createdAt?: string;
  completedAt?: string | null;
  source?: string;
  receiptSentAt?: string | null;
  receiptSentBy?: string | null;
  items?: { name?: string; priceCents?: number; quantity?: number; kds?: 'pending' | 'ready' | 'none'; sentAt?: string; readyAt?: string | null; menuItemId?: number | null }[];
}

export function addOrder(app: TestApp, o: OrderSeed = {}): number {
  const createdAt = o.createdAt ?? app.now().toISOString();
  const items = o.items ?? [{}];
  const total = items.reduce((a, i) => a + (i.priceCents ?? 5000) * (i.quantity ?? 1), 0);
  const id = app.db
    .insert(orders)
    .values({
      tableNo: o.table ?? '5',
      status: o.status ?? 'pending',
      source: o.source ?? 'manual',
      itemsTotalCents: total,
      grandTotalCents: total,
      createdAt,
      completedAt: o.completedAt ?? null,
      waiterId: o.waiterId ?? null,
      waiterName: o.waiterName ?? null,
      receiptSentAt: o.receiptSentAt ?? null,
      receiptSentBy: o.receiptSentBy ?? null,
    })
    .returning({ id: orders.id })
    .get().id;
  for (const i of items) {
    app.db
      .insert(orderItems)
      .values({
        orderId: id,
        menuItemId: i.menuItemId ?? null,
        itemName: i.name ?? 'Burger',
        priceCents: i.priceCents ?? 5000,
        quantity: i.quantity ?? 1,
        kdsStatus: i.kds ?? 'none',
        kdsSentAt: i.sentAt ?? createdAt,
        kdsReadyAt: i.readyAt ?? null,
      })
      .run();
  }
  return id;
}

export function addReceipt(app: TestApp, orderId: number, capturedById: number, method = 'Telebirr', imagePath = 'rc_20261221_080000_aaaaaaaaaaaa.jpg'): number {
  return app.db
    .insert(paymentReceipts)
    .values({ orderId, method, imagePath, expectedAmountCents: 5000, capturedById, capturedByName: 'x' })
    .returning({ id: paymentReceipts.id })
    .get().id;
}

export function addRequest(app: TestApp, type: string, tableNo: string, clearedAt: string | null = null): number {
  return app.db.insert(requests).values({ type, tableNo, clearedAt }).returning({ id: requests.id }).get().id;
}
