import { eq } from 'drizzle-orm';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { orders, paymentReceipts } from '../../db/schema';
import type { AppContext } from '../context';
import type { Viewer } from './orders';

const CONTENT_TYPES: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

/** Legacy names look like `rc_20261215_110940_8635f4a5b704.jpg`: letters, digits, `_`, `-`, and one extension. */
const SAFE_NAME = /^[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/;

export const receiptsDir = (app: AppContext): string => path.resolve(/* turbopackIgnore: true */ app.config.storageDir, 'receipts');

export type ReceiptImage =
  | { ok: true; body: ReadableStream<Uint8Array>; contentType: string; size: number }
  | { ok: false; error: 'not_found' | 'not_allowed' };

/**
 * Open a receipt photo. The file is found through the database row, never
 * through anything the request supplies: the request carries only the id.
 * A waitress may open receipts of her own orders only.
 */
export async function openReceiptImage(app: AppContext, viewer: Viewer, receiptId: number): Promise<ReceiptImage> {
  const row = app.db
    .select({ imagePath: paymentReceipts.imagePath, waiterId: orders.waiterId })
    .from(paymentReceipts)
    .innerJoin(orders, eq(orders.id, paymentReceipts.orderId))
    .where(eq(paymentReceipts.id, receiptId))
    .get();
  if (!row) return { ok: false, error: 'not_found' };
  if (viewer.role === 'waitress' && row.waiterId !== viewer.id) return { ok: false, error: 'not_allowed' };

  // Defence in depth: a stored value that is not a plain file name is never opened.
  const contentType = CONTENT_TYPES[path.extname(row.imagePath).toLowerCase()];
  if (!SAFE_NAME.test(row.imagePath) || !contentType) return { ok: false, error: 'not_found' };

  const file = path.join(receiptsDir(app), row.imagePath);
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return { ok: false, error: 'not_found' };
  const stream = createReadStream(file);
  return { ok: true, body: Readable.toWeb(stream) as ReadableStream<Uint8Array>, contentType, size: info.size };
}
