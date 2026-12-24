/**
 * Order writes: place an order, add, remove and reduce items, reject, complete.
 * Every function runs its reads and writes in one transaction, recomputes the
 * totals from the stored item rows, and reports a refusal by throwing a
 * `DomainError` (which rolls the transaction back).
 */
import { writeTransaction } from '../../db/client';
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
import { errorMessage } from '../errors';

export const TABLE_NO_MAX = 50;
export const ADMIN_PIN_LOCKOUT_LIMIT = 5;
/** The payment split may be this far (in cents) from the total, as the cashier page allows (A5). */
export const SPLIT_TOLERANCE_CENTS = 50;

type Actor = SessionStaff;

const sameTable = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

async function waitressMayOrder(app: AppContext): Promise<boolean> {
  return await getSetting(app.db, 'waitress_manual_order') === '1';
}

/** True while a cashier may still reject the order or remove its items, by the server clock. */
export async function withinRejectWindow(app: AppContext, createdAt: string, db: Executor = app.db): Promise<boolean> {
  const created = Date.parse(createdAt);
  if (Number.isNaN(created)) return false;
  return app.now().getTime() - created <= await rejectWindowSeconds(db) * 1000;
}

async function insertLines(tx: Executor, orderId: number, lines: CartLine[], now: Date): Promise<void> {
  for (const l of lines) {
    await tx.insert(orderItems)
      .values({ orderId, menuItemId: l.menuItemId, itemName: l.name, priceCents: l.priceCents, quantity: l.quantity, kdsStatus: l.kdsStatus, kdsSentAt: now.toISOString() });
  }
}

/** Recompute `items_total_cents` and `grand_total_cents` from the stored rows. Returns the items total. */
async function recomputeTotals(tx: Executor, orderId: number): Promise<number> {
  const total =
    (await tx
      .select({ t: sql<number>`coalesce(sum(${orderItems.priceCents} * ${orderItems.quantity}), 0)` })
      .from(orderItems)
      .where(eq(orderItems.orderId, orderId)))[0]?.t ?? 0;
  await tx.update(orders)
    .set({ itemsTotalCents: total, grandTotalCents: sql`${total} + ${orders.tipCents}` })
    .where(eq(orders.id, orderId));
  return total;
}

// ---- manual_order -----------------------------------------------------------

export interface ManualOrderInput {
  tableNo: string;
  items: unknown;
  waiterId: number;
}

export async function placeManualOrder(app: AppContext, actor: Actor, input: ManualOrderInput): Promise<{ id: number }> {
  if (actor.role === 'waitress' && !await waitressMayOrder(app)) throw new DomainError('waitress_cannot_order');
  const tableNo = input.tableNo.trim();
  if (!tableNo || tableNo.length > TABLE_NO_MAX) throw new DomainError('table_required');

  return writeTransaction(app.db, async (tx) => {
    const lines = await resolveCart(tx, input.items);

    let waiterId: number | null;
    let waiterName: string | null;
    if (actor.role === 'waitress') {
      waiterId = actor.id;
      waiterName = actor.name;
    } else if (input.waiterId > 0) {
      const waiter = (await activeWaitresses(tx)).find((w) => w.id === input.waiterId);
      if (!waiter) throw new DomainError('waiter_invalid');
      waiterId = waiter.id;
      waiterName = waiter.name;
    } else {
      if ((await activeWaitresses(tx)).length > 0) throw new DomainError('waiter_required');
      waiterId = null;
      waiterName = null;
    }

    const open = (await tx.select().from(orders).where(eq(orders.status, 'pending')).orderBy(orders.id)).find((o) => sameTable(o.tableNo, tableNo));
    if (open) throw new DomainError('table_in_use', { table_no: open.tableNo, waiter_name: open.waiterName });

    const now = app.now();
    const total = lines.reduce((a, l) => a + l.priceCents * l.quantity, 0);
    const order = (await tx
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
      .returning({ id: orders.id }))[0]!;
    await insertLines(tx, order.id, lines, now);
    return { id: order.id };
  });
}

// ---- update_order -----------------------------------------------------------

async function loadPending(tx: Executor, orderId: number) {
  const order = (await tx.select().from(orders).where(eq(orders.id, orderId)))[0];
  if (!order || order.status !== 'pending') throw new DomainError('order_not_editable');
  return order;
}

export async function addItemsToOrder(app: AppContext, actor: Actor, input: { orderId: number; items: unknown }): Promise<void> {
  if (actor.role === 'waitress' && !await waitressMayOrder(app)) throw new DomainError('not_allowed');
  await writeTransaction(app.db, async (tx) => {
    const order = await loadPending(tx, input.orderId);
    if (actor.role === 'waitress' && order.waiterId !== actor.id) throw new DomainError('not_allowed');
    // Each add becomes new rows: a line already cooked keeps its own kitchen state.
    await insertLines(tx, order.id, await resolveCart(tx, input.items), app.now());
    await recomputeTotals(tx, order.id);
  });
}

export async function removeOrderItem(app: AppContext, actor: Actor, input: { orderItemId: number }): Promise<void> {
  if (actor.role === 'waitress') throw new DomainError('not_allowed');
  await writeTransaction(app.db, async (tx) => {
    const item = (await tx.select().from(orderItems).where(eq(orderItems.id, input.orderItemId)))[0];
    if (!item) throw new DomainError('order_not_editable');
    const order = await loadPending(tx, item.orderId);
    if (actor.role !== 'admin' && !await withinRejectWindow(app, order.createdAt, tx)) throw new DomainError('admin_required');

    await tx.insert(orderEvents)
      .values({
        orderId: order.id,
        orderItemId: item.id,
        kind: 'item_removed',
        itemName: item.itemName,
        quantity: item.quantity,
        valueCents: item.priceCents * item.quantity,
        staffId: actor.id,
        at: app.now().toISOString(),
      });
    await tx.delete(orderItems).where(eq(orderItems.id, item.id));
    // The order stays pending even with no items left; the legacy data has such an order (#11012).
    await recomputeTotals(tx, order.id);
  });
}

export async function reduceItemQuantity(app: AppContext, actor: Actor, input: { orderItemId: number; quantity: number }): Promise<void> {
  if (actor.role !== 'admin') throw new DomainError(actor.role === 'cashier' ? 'admin_required' : 'not_allowed');
  await writeTransaction(app.db, async (tx) => {
    const item = (await tx.select().from(orderItems).where(eq(orderItems.id, input.orderItemId)))[0];
    if (!item) throw new DomainError('order_not_editable');
    const order = await loadPending(tx, item.orderId);
    if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity >= item.quantity) throw new DomainError('invalid_quantity');

    const reducedBy = item.quantity - input.quantity;
    await tx.insert(orderEvents)
      .values({
        orderId: order.id,
        orderItemId: item.id,
        kind: 'qty_reduced',
        itemName: item.itemName,
        quantity: reducedBy,
        valueCents: item.priceCents * reducedBy,
        staffId: actor.id,
        at: app.now().toISOString(),
      });
    await tx.update(orderItems).set({ quantity: input.quantity }).where(eq(orderItems.id, item.id));
    await recomputeTotals(tx, order.id);
  });
}

// ---- delete_order -----------------------------------------------------------

/** Does the PIN belong to any active admin? */
async function matchesAnAdminPin(app: AppContext, pin: string): Promise<boolean> {
  const admins = await app.db
    .select({ hash: staff.pinHash })
    .from(staff)
    .where(and(eq(staff.role, 'admin'), eq(staff.active, true), sql`${staff.deletedAt} is null`, sql`${staff.pinHash} is not null`));
  for (const a of admins) if (a.hash && (await verifyPin(pin, a.hash))) return true;
  return false;
}

export async function rejectOrder(app: AppContext, actor: Actor, input: { orderId: number; adminPin?: string }): Promise<void> {
  if (actor.role !== 'admin' && actor.role !== 'cashier') throw new DomainError('not_allowed');

  const order = (await app.db.select().from(orders).where(eq(orders.id, input.orderId)))[0];
  if (!order || order.status !== 'pending') throw new DomainError('order_not_found_or_completed');

  // A cashier past the reject window needs an admin to vouch with a PIN. Wrong guesses count toward lockout.
  if (actor.role === 'cashier' && !await withinRejectWindow(app, order.createdAt)) {
    if (!input.adminPin) throw new DomainError('admin_pin_required');
    const gate = await beginAttempt(app.db, [{ key: `adminpin:${actor.id}`, limit: ADMIN_PIN_LOCKOUT_LIMIT }], app.now());
    if (gate.locked) throw new DomainError('too_many_attempts', { retry_after_seconds: gate.retryAfterSeconds });
    if (!(await matchesAnAdminPin(app, input.adminPin))) throw new DomainError('wrong_admin_pin');
    // A correct admin PIN forgets the earlier wrong tries too, as the master reset does.
    await clearAttempts(app.db, `adminpin:${actor.id}`);
  }

  await writeTransaction(app.db, async (tx) => {
    const fresh = (await tx.select().from(orders).where(eq(orders.id, order.id)))[0];
    if (!fresh || fresh.status !== 'pending') throw new DomainError('order_not_found_or_completed');
    const at = app.now().toISOString();
    await tx.update(orders).set({ status: 'cancelled', cancelledById: actor.id, cancelledAt: at }).where(eq(orders.id, order.id));
    await tx.insert(orderEvents).values({ orderId: order.id, kind: 'order_rejected', valueCents: fresh.grandTotalCents, staffId: actor.id, at });
  });
  await runHook(app, { orderId: order.id, outcome: 'cancelled', staffId: actor.id, staffName: actor.name });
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

export async function completeOrder(app: AppContext, actor: Actor, input: CompleteOrderInput): Promise<void> {
  if (actor.role === 'waitress') throw new DomainError('waitress_cannot_complete');
  if (actor.role !== 'admin' && actor.role !== 'cashier') throw new DomainError('not_allowed');

  await writeTransaction(app.db, async (tx) => {
    const order = (await tx.select().from(orders).where(eq(orders.id, input.orderId)))[0];
    if (!order || order.status !== 'pending') throw new DomainError('order_not_found_or_completed');

    // Payment methods: one or two, different, all configured.
    const configured = await paymentMethods(tx);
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

    const itemsTotal = await recomputeTotals(tx, order.id);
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
    if (actor.role !== 'admin' && orderNeedsReceipt(order.tableNo, await loadReceiptRules(tx))) {
      for (const method of chosen) {
        if (!method!.needsReceipt) continue;
        const has = (await tx
          .select({ id: paymentReceipts.id })
          .from(paymentReceipts)
          .where(and(eq(paymentReceipts.orderId, order.id), eq(paymentReceipts.method, method!.name))))[0];
        if (!has) throw new DomainError('receipt_required');
      }
    }

    await tx.update(orders)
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
      .where(eq(orders.id, order.id));
  });
  await runHook(app, { orderId: input.orderId, outcome: 'completed', staffId: actor.id, staffName: actor.name });
}

async function runHook(app: AppContext, event: Parameters<typeof onOrderClosed>[1]): Promise<void> {
  try {
    await onOrderClosed(app, event);
  } catch (err) {
    console.error('onOrderClosed failed:', errorMessage(err));
  }
}

