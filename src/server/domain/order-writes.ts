/**
 * Order writes: place an order, add, remove and reduce items, reject, complete.
 * Every function runs its reads and writes in one transaction, recomputes the
 * totals from the stored item rows, and reports a refusal by throwing a
 * `DomainError` (which rolls the transaction back).
 */
import { and, eq, sql } from 'drizzle-orm';
import { orderEvents, orderItems, orders, paymentReceipts, staff } from '../../db/schema';
import type { AppContext } from '../context';
import { beginAttempt, clearAttempts } from '../auth/lockout';
import { verifyPin } from '../auth/pin';
import type { SessionStaff } from '../auth/sessions';
import { resolveCart, type CartLine } from './cart';
import { DomainError } from './errors';
import { birrToCents, formatBirrAmount } from './money';
import { onOrderClosed } from './order-hooks';
import { loadReceiptRules, orderNeedsReceipt } from './receipt-rules';
import { activeWaitresses } from './requests';
import { getSetting, paymentMethods, rejectWindowSeconds } from './settings';
import type { Executor } from './tx';

export const TABLE_NO_MAX = 50;
export const ADMIN_PIN_LOCKOUT_LIMIT = 5;
/** The payment split may be this far (in cents) from the total, as the cashier page allows (A5). */
export const SPLIT_TOLERANCE_CENTS = 50;

type Actor = SessionStaff;

const sameTable = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

function waitressMayOrder(app: AppContext): boolean {
  return getSetting(app.db, 'waitress_manual_order') === '1';
}

/** True while a cashier may still reject the order or remove its items, by the server clock. */
export function withinRejectWindow(app: AppContext, createdAt: string): boolean {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return false;
  return app.now().getTime() - created <= rejectWindowSeconds(app.db) * 1000;
}

function insertLines(tx: Executor, orderId: number, lines: CartLine[], now: Date): void {
  for (const l of lines) {
    tx.insert(orderItems)
      .values({ orderId, menuItemId: l.menuItemId, itemName: l.name, priceCents: l.priceCents, quantity: l.quantity, kdsStatus: l.kdsStatus, kdsSentAt: now.toISOString() })
      .run();
  }
}

/** Recompute `items_total_cents` and `grand_total_cents` from the stored rows. Returns the items total. */
function recomputeTotals(tx: Executor, orderId: number): number {
  const total =
    tx
      .select({ t: sql<number>`coalesce(sum(${orderItems.priceCents} * ${orderItems.quantity}), 0)` })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId))
      .get()?.t ?? 0;
  tx.update(orders)
    .set({ itemsTotalCents: total, grandTotalCents: sql`${total} + ${orders.tipCents}` })
    .where(eq(orders.id, orderId))
    .run();
  return total;
}

// ---- manual_order -----------------------------------------------------------

export interface ManualOrderInput {
  tableNo: string;
  items: unknown;
  waiterId: number;
}

export function placeManualOrder(app: AppContext, actor: Actor, input: ManualOrderInput): { id: number } {
  if (actor.role === 'waitress' && !waitressMayOrder(app)) throw new DomainError('waitress_cannot_order');
  const tableNo = input.tableNo.trim();
  if (!tableNo || tableNo.length > TABLE_NO_MAX) throw new DomainError('table_required');

  return app.db.transaction((tx) => {
    const lines = resolveCart(tx, input.items);

    let waiterId: number | null;
    let waiterName: string | null;
    if (actor.role === 'waitress') {
      waiterId = actor.id;
      waiterName = actor.name;
    } else if (input.waiterId > 0) {
      const waiter = activeWaitresses(tx).find((w) => w.id === input.waiterId);
      if (!waiter) throw new DomainError('waiter_invalid');
      waiterId = waiter.id;
      waiterName = waiter.name;
    } else {
      if (activeWaitresses(tx).length > 0) throw new DomainError('waiter_required');
      waiterId = null;
      waiterName = null;
    }

    const open = tx.select().from(orders).where(eq(orders.status, 'pending')).all().find((o) => sameTable(o.tableNo, tableNo));
    if (open) throw new DomainError('table_in_use', { table_no: open.tableNo, waiter_name: open.waiterName });

    const now = app.now();
    const total = lines.reduce((a, l) => a + l.priceCents * l.quantity, 0);
    const order = tx
      .insert(orders)
      .values({
        tableNo,
        status: 'pending',
        source: 'manual',
        itemsTotalCents: total,
        grandTotalCents: total,
        createdAt: now.toISOString(),
        waiterId,
        waiterName,
      })
      .returning({ id: orders.id })
      .get();
    insertLines(tx, order.id, lines, now);
    return { id: order.id };
  });
}

// ---- update_order -----------------------------------------------------------

function loadPending(tx: Executor, orderId: number) {
  const order = tx.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order || order.status !== 'pending') throw new DomainError('order_not_editable');
  return order;
}

export function addItemsToOrder(app: AppContext, actor: Actor, input: { orderId: number; items: unknown }): void {
  if (actor.role === 'waitress' && !waitressMayOrder(app)) throw new DomainError('not_allowed');
  app.db.transaction((tx) => {
    const order = loadPending(tx, input.orderId);
    if (actor.role === 'waitress' && order.waiterId !== actor.id) throw new DomainError('not_allowed');
    // Each add becomes new rows: a line already cooked keeps its own kitchen state.
    insertLines(tx, order.id, resolveCart(tx, input.items), app.now());
    recomputeTotals(tx, order.id);
  });
}

export function removeOrderItem(app: AppContext, actor: Actor, input: { orderItemId: number }): void {
  if (actor.role === 'waitress') throw new DomainError('not_allowed');
  app.db.transaction((tx) => {
    const item = tx.select().from(orderItems).where(eq(orderItems.id, input.orderItemId)).get();
    if (!item) throw new DomainError('order_not_editable');
    const order = loadPending(tx, item.orderId);
    if (actor.role !== 'admin' && !withinRejectWindow(app, order.createdAt)) throw new DomainError('admin_required');

    tx.insert(orderEvents)
      .values({
        orderId: order.id,
        orderItemId: item.id,
        kind: 'item_removed',
        itemName: item.itemName,
        quantity: item.quantity,
        valueCents: item.priceCents * item.quantity,
        staffId: actor.id,
        at: app.now().toISOString(),
      })
      .run();
    tx.delete(orderItems).where(eq(orderItems.id, item.id)).run();
    // The order stays pending even with no items left; the legacy data has such an order (#11012).
    recomputeTotals(tx, order.id);
  });
}

export function reduceItemQuantity(app: AppContext, actor: Actor, input: { orderItemId: number; quantity: number }): void {
  if (actor.role !== 'admin') throw new DomainError(actor.role === 'cashier' ? 'admin_required' : 'not_allowed');
  app.db.transaction((tx) => {
    const item = tx.select().from(orderItems).where(eq(orderItems.id, input.orderItemId)).get();
    if (!item) throw new DomainError('order_not_editable');
    const order = loadPending(tx, item.orderId);
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity >= item.quantity) throw new DomainError('invalid_quantity');

    const reducedBy = item.quantity - input.quantity;
    tx.insert(orderEvents)
      .values({
        orderId: order.id,
        orderItemId: item.id,
        kind: 'qty_reduced',
        itemName: item.itemName,
        quantity: reducedBy,
        valueCents: item.priceCents * reducedBy,
        staffId: actor.id,
        at: app.now().toISOString(),
      })
      .run();
    tx.update(orderItems).set({ quantity: input.quantity }).where(eq(orderItems.id, item.id)).run();
    recomputeTotals(tx, order.id);
  });
}

// ---- delete_order -----------------------------------------------------------

/** Does the PIN belong to any active admin? */
async function matchesAnAdminPin(app: AppContext, pin: string): Promise<boolean> {
  const admins = app.db
    .select({ hash: staff.pinHash })
    .from(staff)
    .where(and(eq(staff.role, 'admin'), eq(staff.active, true), sql`${staff.deletedAt} is null`, sql`${staff.pinHash} is not null`))
    .all();
  for (const a of admins) if (a.hash && (await verifyPin(pin, a.hash))) return true;
  return false;
}

export async function rejectOrder(app: AppContext, actor: Actor, input: { orderId: number; adminPin?: string }): Promise<void> {
  if (actor.role !== 'admin' && actor.role !== 'cashier') throw new DomainError('not_allowed');

  const order = app.db.select().from(orders).where(eq(orders.id, input.orderId)).get();
  if (!order || order.status !== 'pending') throw new DomainError('order_not_found_or_completed');

  // A cashier past the reject window needs an admin to vouch with a PIN. Wrong guesses count toward lockout.
  if (actor.role === 'cashier' && !withinRejectWindow(app, order.createdAt)) {
    if (!input.adminPin) throw new DomainError('admin_pin_required');
    const gate = beginAttempt(app.db, [{ key: `adminpin:${actor.id}`, limit: ADMIN_PIN_LOCKOUT_LIMIT }], app.now());
    if (gate.locked) throw new DomainError('too_many_attempts', { retry_after_seconds: gate.retryAfterSeconds });
    if (!(await matchesAnAdminPin(app, input.adminPin))) throw new DomainError('wrong_admin_pin');
    // A correct admin PIN forgets the earlier wrong tries too, as the master reset does.
    clearAttempts(app.db, `adminpin:${actor.id}`);
  }

  app.db.transaction((tx) => {
    const fresh = tx.select().from(orders).where(eq(orders.id, order.id)).get();
    if (!fresh || fresh.status !== 'pending') throw new DomainError('order_not_found_or_completed');
    const at = app.now().toISOString();
    tx.update(orders).set({ status: 'cancelled', cancelledById: actor.id, cancelledAt: at }).where(eq(orders.id, order.id)).run();
    tx.insert(orderEvents).values({ orderId: order.id, kind: 'order_rejected', valueCents: fresh.grandTotalCents, staffId: actor.id, at }).run();
  });
  runHook(app, { orderId: order.id, outcome: 'cancelled', staffId: actor.id, staffName: actor.name });
}

// ---- complete_order ----------------------------------------------------------

export interface CompleteOrderInput {
  orderId: number;
  methods: string[];
  /** Amounts in Birr, as the page sends them. One per method. */
  amounts: number[];
  tip: number;
  tipNote: string;
  tipWaiter: string;
}

/** The legacy `payment_methods` text: `Cash`, or `CBE: 1,000 Br + Cash: 40 Br` for a split. */
export function paymentSummary(methods: string[], amountsCents: number[]): string {
  if (methods.length === 1) return methods[0]!;
  return methods.map((m, i) => `${m}: ${formatBirrAmount(amountsCents[i]!)} Br`).join(' + ');
}

export function completeOrder(app: AppContext, actor: Actor, input: CompleteOrderInput): void {
  if (actor.role === 'waitress') throw new DomainError('waitress_cannot_complete');
  if (actor.role !== 'admin' && actor.role !== 'cashier') throw new DomainError('not_allowed');

  app.db.transaction((tx) => {
    const order = tx.select().from(orders).where(eq(orders.id, input.orderId)).get();
    if (!order || order.status !== 'pending') throw new DomainError('order_not_found_or_completed');

    // Payment methods: one or two, different, all configured.
    const configured = paymentMethods(app.db);
    const { methods } = input;
    if (methods.length < 1 || methods.length > 2 || new Set(methods).size !== methods.length) throw new DomainError('invalid_payment_method');
    const chosen = methods.map((m) => configured.find((c) => c.name === m));
    if (chosen.some((c) => !c)) throw new DomainError('invalid_payment_method');

    // Amounts and tip.
    const amountCents = input.amounts.map(birrToCents);
    if (input.amounts.length !== methods.length || amountCents.some((a) => a === null || a < 0)) throw new DomainError('invalid_amount');
    const tipCents = birrToCents(input.tip);
    if (tipCents === null || tipCents < 0) throw new DomainError('invalid_amount');
    const tipWaiter = input.tipWaiter.trim();
    if (tipCents > 0 && !tipWaiter) throw new DomainError('tip_waiter_required');

    const itemsTotal = recomputeTotals(tx, order.id);
    if (itemsTotal <= 0) throw new DomainError('empty_cart');
    const grand = itemsTotal + tipCents;

    // The server's total is the one that is stored. A split must land within 0.5 Br of it.
    let finalAmounts: number[];
    if (methods.length === 1) {
      finalAmounts = [grand];
    } else {
      const [a1, a2] = amountCents as [number, number];
      if (Math.abs(a1 + a2 - grand) > SPLIT_TOLERANCE_CENTS) throw new DomainError('payment_mismatch');
      const first = Math.min(a1, grand);
      finalAmounts = [first, grand - first];
    }

    // A bank payment needs its receipt photo, unless the caller is an admin or the table is exempt.
    if (actor.role !== 'admin' && orderNeedsReceipt(order.tableNo, loadReceiptRules(app.db))) {
      for (const method of chosen) {
        if (!method!.needsReceipt) continue;
        const has = tx
          .select({ id: paymentReceipts.id })
          .from(paymentReceipts)
          .where(and(eq(paymentReceipts.orderId, order.id), eq(paymentReceipts.method, method!.name)))
          .get();
        if (!has) throw new DomainError('receipt_required');
      }
    }

    tx.update(orders)
      .set({
        status: 'completed',
        itemsTotalCents: itemsTotal,
        grandTotalCents: grand,
        tipCents,
        tipNote: input.tipNote.trim() || null,
        tipWaiter: tipWaiter || null,
        paymentMethods: paymentSummary(methods, finalAmounts),
        paymentMethod1: methods[0]!,
        paymentAmount1Cents: finalAmounts[0]!,
        paymentMethod2: methods[1] ?? null,
        paymentAmount2Cents: methods.length === 2 ? finalAmounts[1]! : null,
        completedAt: app.now().toISOString(),
        completedById: actor.id,
        completedByName: actor.name,
      })
      .where(eq(orders.id, order.id))
      .run();
  });
  runHook(app, { orderId: input.orderId, outcome: 'completed', staffId: actor.id, staffName: actor.name });
}

function runHook(app: AppContext, event: Parameters<typeof onOrderClosed>[1]): void {
  try {
    onOrderClosed(app, event);
  } catch (err) {
    console.error('onOrderClosed failed:', err instanceof Error ? err.message : 'unknown error');
  }
}

