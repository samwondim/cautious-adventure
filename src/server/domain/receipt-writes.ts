/** Receipt photos: upload (replacing a retake) and the waitress's "send to cashier". */
import { and, eq, inArray } from 'drizzle-orm';
import { orders, paymentReceipts } from '../../db/schema';
import type { AppContext } from '../context';
import type { SessionStaff } from '../auth/sessions';
import { DomainError } from './errors';
import { randomHex, readImageUpload, removeStoredFile, storeFile } from './images';
import { receiptsDir } from './receipt-files';
import { loadReceiptRules, orderNeedsReceipt } from './receipt-rules';
import { paymentMethods } from './settings';
import { addisStamp } from './time';

const RECEIPT_TYPES = ['jpg', 'png', 'webp'] as const;

export interface ReceiptUploadInput {
  orderId: number;
  method: string;
  image: FormDataEntryValue | null;
}

/** Order must be pending; a waitress may only touch her own. */
function loadOrderFor(app: AppContext, actor: SessionStaff, orderId: number) {
  const order = app.db.select().from(orders).where(eq(orders.id, orderId)).get();
  if (!order || order.status !== 'pending') throw new DomainError('order_not_found_or_completed');
  if (actor.role === 'waitress' && order.waiterId !== actor.id) throw new DomainError('not_allowed');
  return order;
}

export async function uploadReceipt(app: AppContext, actor: SessionStaff, input: ReceiptUploadInput): Promise<{ id: number }> {
  const order = loadOrderFor(app, actor, input.orderId);
  if (!paymentMethods(app.db).some((m) => m.name === input.method && m.needsReceipt)) throw new DomainError('receipt_not_needed');

  const upload = await readImageUpload(input.image, RECEIPT_TYPES);
  if (!upload) throw new DomainError('image_required');

  const now = app.now();
  const fileName = `rc_${addisStamp(now)}_${randomHex(6)}.${upload.ext}`;
  const dir = receiptsDir(app);
  await storeFile(dir, fileName, upload.bytes);

  let replaced: string[];
  let id: number;
  try {
    ({ id, replaced } = app.db.transaction((tx) => {
      const fresh = tx.select({ status: orders.status, grand: orders.grandTotalCents }).from(orders).where(eq(orders.id, order.id)).get();
      if (!fresh || fresh.status !== 'pending') throw new DomainError('order_not_found_or_completed');
      const old = tx
        .select({ id: paymentReceipts.id, imagePath: paymentReceipts.imagePath })
        .from(paymentReceipts)
        .where(and(eq(paymentReceipts.orderId, order.id), eq(paymentReceipts.method, input.method)))
        .all();
      if (old.length) tx.delete(paymentReceipts).where(inArray(paymentReceipts.id, old.map((o) => o.id))).run();
      const at = now.toISOString();
      const row = tx
        .insert(paymentReceipts)
        .values({
          orderId: order.id,
          method: input.method,
          imagePath: fileName,
          expectedAmountCents: fresh.grand,
          capturedById: actor.id,
          capturedByName: actor.name,
          createdAt: at,
          capturedAt: at,
          confirmed: true,
          confirmedAt: at,
        })
        .returning({ id: paymentReceipts.id })
        .get();
      return { id: row.id, replaced: old.map((o) => o.imagePath) };
    }));
  } catch (err) {
    await removeStoredFile(dir, fileName); // the new photo is useless without its row
    throw err;
  }
  // The new photo is stored and recorded: only now is the old one safe to delete.
  for (const old of replaced) await removeStoredFile(dir, old);
  return { id };
}

/** A waitress tells the cashier the receipt photos are ready. */
export function submitReceipts(app: AppContext, actor: SessionStaff, input: { orderId: number; methods: string[] }): void {
  if (actor.role !== 'waitress') throw new DomainError('not_allowed');
  app.db.transaction((tx) => {
    const order = loadOrderFor(app, actor, input.orderId);
    const needed = paymentMethods(app.db).filter((m) => m.needsReceipt).map((m) => m.name);
    if (!orderNeedsReceipt(order.tableNo, loadReceiptRules(app.db)) || input.methods.some((m) => !needed.includes(m))) {
      throw new DomainError('receipt_not_needed');
    }
    const have = new Set(
      tx.select({ method: paymentReceipts.method }).from(paymentReceipts).where(eq(paymentReceipts.orderId, order.id)).all().map((r) => r.method),
    );
    if (input.methods.length === 0 || input.methods.some((m) => !have.has(m))) throw new DomainError('receipt_photo_missing');
    tx.update(orders).set({ receiptSentAt: app.now().toISOString(), receiptSentBy: actor.name }).where(eq(orders.id, order.id)).run();
  });
}
