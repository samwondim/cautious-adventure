/** Insert fixtures straight into a test database. Money is in cents; times are UTC ISO strings. */
import { kdsLog, menuCategories, menuItems, orderItems, orders, paymentReceipts, requests, settings } from '../../src/db/schema';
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

export function addReceipt(app: TestApp, orderId: number, capturedById: number, method = 'Telebirr', imagePath = 'rc_20261221_080000_aaaaaaaaaaaa.jpg', expectedAmountCents = 5000): number {
  return app.db
    .insert(paymentReceipts)
    .values({ orderId, method, imagePath, expectedAmountCents, capturedById, capturedByName: 'x' })
    .returning({ id: paymentReceipts.id })
    .get().id;
}

export function addRequest(app: TestApp, type: string, tableNo: string, clearedAt: string | null = null): number {
  return app.db.insert(requests).values({ type, tableNo, clearedAt }).returning({ id: requests.id }).get().id;
}

export interface CompletedSeed {
  table?: string;
  /** UTC ISO instant. */
  completedAt: string;
  /** `[method, cents]`, one or two. */
  pay: [string, number][];
  tipCents?: number;
  tipTo?: string | null;
  waiterName?: string | null;
  staffId?: number | null;
  staffName?: string | null;
  items?: { name: string; priceCents: number; quantity: number }[];
}

/** A completed order with its payment split and tip. The items total is the sum of the items; the grand total adds the tip. */
export function addCompletedOrder(app: TestApp, o: CompletedSeed): number {
  const items = o.items ?? [{ name: 'Burger', priceCents: o.pay.reduce((a, [, c]) => a + c, 0) - (o.tipCents ?? 0), quantity: 1 }];
  const itemsTotal = items.reduce((a, i) => a + i.priceCents * i.quantity, 0);
  const tip = o.tipCents ?? 0;
  const id = app.db
    .insert(orders)
    .values({
      tableNo: o.table ?? '5',
      status: 'completed',
      itemsTotalCents: itemsTotal,
      grandTotalCents: itemsTotal + tip,
      tipCents: tip,
      tipWaiter: o.tipTo ?? null,
      paymentMethods: o.pay.map(([m, c]) => `${m}: ${c / 100} Br`).join(' + '),
      paymentMethod1: o.pay[0]?.[0] ?? null,
      paymentAmount1Cents: o.pay[0]?.[1] ?? null,
      paymentMethod2: o.pay[1]?.[0] ?? null,
      paymentAmount2Cents: o.pay[1]?.[1] ?? null,
      createdAt: new Date(Date.parse(o.completedAt) - 600_000).toISOString(),
      completedAt: o.completedAt,
      completedById: o.staffId ?? null,
      completedByName: o.staffName ?? null,
      waiterName: o.waiterName ?? null,
    })
    .returning({ id: orders.id })
    .get().id;
  for (const i of items) {
    app.db.insert(orderItems).values({ orderId: id, itemName: i.name, priceCents: i.priceCents, quantity: i.quantity, kdsStatus: 'none', kdsSentAt: o.completedAt }).run();
  }
  return id;
}

export interface KdsLogSeed {
  orderId: number;
  orderItemId?: number;
  menuItemId: number;
  table?: string;
  name: string;
  quantity?: number;
  readyAt: string;
  prepSeconds?: number | null;
  readyBy?: string;
}

/** A kitchen-log line. The order and order item need not exist: the legacy history has lines for deleted ones. */
export function addKdsLog(app: TestApp, k: KdsLogSeed): number {
  return app.db
    .insert(kdsLog)
    .values({
      orderId: k.orderId,
      orderItemId: k.orderItemId ?? 0,
      menuItemId: k.menuItemId,
      tableNo: k.table ?? '5',
      itemName: k.name,
      quantity: k.quantity ?? 1,
      sentAt: new Date(Date.parse(k.readyAt) - (k.prepSeconds ?? 0) * 1000).toISOString(),
      readyAt: k.readyAt,
      prepSeconds: k.prepSeconds === undefined ? 60 : k.prepSeconds,
      readyBy: k.readyBy ?? 'Cook',
    })
    .returning({ id: kdsLog.id })
    .get().id;
}
