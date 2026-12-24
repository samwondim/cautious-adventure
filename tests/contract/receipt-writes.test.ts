import { eq } from 'drizzle-orm';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orders, paymentReceipts } from '../../src/db/schema';
import { callLegacyForm, createTestApp, T0, type TestApp } from '../helpers/app';
import { addAndLogin, GIF, JPEG, PNG, post, WEBP, type Person } from '../helpers/people';
import { addOrder, setSetting } from '../helpers/seed';

let app: TestApp;
let admin: Person, cashier: Person, netsi: Person, addisu: Person, kitchen: Person;

beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
  cashier = await addAndLogin(app, 'cashier', 'cashier');
  netsi = await addAndLogin(app, 'netsi', 'waitress');
  addisu = await addAndLogin(app, 'addisu', 'waitress');
  kitchen = await addAndLogin(app, 'kitchen', 'kitchen');
});
afterEach(() => app.cleanup());

const receiptsDir = () => path.join(app.config.storageDir, 'receipts');
const files = () => (existsSync(receiptsDir()) ? readdirSync(receiptsDir()) : []);
const rows = async (orderId: number) => await app.db.select().from(paymentReceipts).where(eq(paymentReceipts.orderId, orderId)).orderBy(paymentReceipts.id);
const mine = (table = '5') => addOrder(app, { table, waiterId: netsi.id, waiterName: 'netsi', items: [{ priceCents: 90000, quantity: 1 }] });

function upload(who: Person | null, fields: Record<string, string | Buffer | null>, fileName = 'receipt.jpg') {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === null) continue;
    if (typeof v === 'string') form.set(k, v);
    else form.set(k, new Blob([new Uint8Array(v)]), fileName);
  }
  return callLegacyForm('receipt_upload', form, { cookie: who?.cookie ?? null });
}

describe('receipt_upload', () => {
  it('stores the photo under a legacy-style name in Addis time and records the row', async () => {
    const id = await mine();
    const res = await upload(cashier, { order_id: String(id), method: 'CBE', image: JPEG });
    expect(res.body).toEqual({ ok: true, receipt: { id: expect.any(Number) } });
    const [row] = await rows(id);
    expect(row).toMatchObject({
      id: (res.body.receipt as { id: number }).id,
      method: 'CBE',
      expectedAmountCents: 90000,
      capturedById: cashier.id,
      capturedByName: 'cashier',
      confirmed: true,
      capturedAt: T0.toISOString(),
    });
    // 08:00 UTC is 11:00 in Addis.
    expect(row!.imagePath).toMatch(/^rc_20261221_110000_[0-9a-f]{12}\.jpg$/);
    expect(files()).toEqual([row!.imagePath]);
    expect(readFileSync(path.join(receiptsDir(), row!.imagePath)).equals(JPEG)).toBe(true);
  });

  it('is open to admin, cashier and the waitress who owns the order', async () => {
    for (const who of [admin, cashier, netsi]) {
      const id = await mine(`T${who.id}`);
      expect((await upload(who, { order_id: String(id), method: 'Telebirr', image: JPEG })).body.ok).toBe(true);
    }
  });

  it('refuses another waitress, the kitchen account and anonymous callers', async () => {
    const id = await mine();
    expect((await upload(addisu, { order_id: String(id), method: 'CBE', image: JPEG })).body.error).toBe('not_allowed');
    expect((await upload(kitchen, { order_id: String(id), method: 'CBE', image: JPEG })).body.error).toBe('not_allowed');
    expect((await upload(null, { order_id: String(id), method: 'CBE', image: JPEG })).body.error).toBe('not_authenticated');
    expect(files()).toEqual([]);
  });

  it('needs a pending order', async () => {
    for (const id of [await addOrder(app, { status: 'completed' }), await addOrder(app, { table: '2', status: 'cancelled' }), 9999]) {
      expect((await upload(cashier, { order_id: String(id), method: 'CBE', image: JPEG })).body.error).toBe('order_not_found_or_completed');
    }
  });

  it('needs a method that needs a receipt', async () => {
    const id = await mine();
    for (const method of ['Cash', 'Bitcoin']) {
      expect((await upload(cashier, { order_id: String(id), method, image: JPEG })).body.error).toBe('receipt_not_needed');
    }
  });

  it('answers invalid_request for missing or malformed fields', async () => {
    expect((await upload(cashier, { method: 'CBE', image: JPEG })).body.error).toBe('invalid_request');
    expect((await upload(cashier, { order_id: 'abc', method: 'CBE', image: JPEG })).body.error).toBe('invalid_request');
    expect((await upload(cashier, { order_id: '1', image: JPEG })).body.error).toBe('invalid_request');
  });

  it('answers image_required when no photo, or an empty one, arrives', async () => {
    const id = await mine();
    expect((await upload(cashier, { order_id: String(id), method: 'CBE' })).body.error).toBe('image_required');
    expect((await upload(cashier, { order_id: String(id), method: 'CBE', image: Buffer.alloc(0) })).body.error).toBe('image_required');
    expect((await upload(cashier, { order_id: String(id), method: 'CBE', image: 'not a file' })).body.error).toBe('image_required');
  });

  it('accepts JPEG, PNG and WEBP by their bytes and names the file after what it is', async () => {
    const seen: string[] = [];
    for (const [bytes, method] of [[PNG, 'CBE'], [WEBP, 'Telebirr'], [JPEG, 'Hiyaw']] as const) {
      const id = await mine(`T-${method}`);
      // The client's file name is a lie in every case.
      expect((await upload(cashier, { order_id: String(id), method, image: bytes }, 'receipt.txt')).body.ok).toBe(true);
      seen.push(path.extname((await rows(id))[0]!.imagePath));
    }
    expect(seen).toEqual(['.png', '.webp', '.jpg']);
  });

  it('answers bad_image_type for a GIF, a text file named .jpg, and a truncated header', async () => {
    const id = await mine();
    for (const bytes of [GIF, Buffer.from('<?php echo 1; ?>'), Buffer.from([0xff, 0xd8])]) {
      expect((await upload(cashier, { order_id: String(id), method: 'CBE', image: bytes }, 'receipt.jpg')).body.error).toBe('bad_image_type');
    }
    expect(files()).toEqual([]);
    expect(await rows(id)).toHaveLength(0);
  });

  it('answers image_too_large above 8 MB, and accepts exactly 8 MB', async () => {
    const id = await mine();
    const big = (n: number) => Buffer.concat([JPEG, Buffer.alloc(n - JPEG.length)]);
    expect((await upload(cashier, { order_id: String(id), method: 'CBE', image: big(8 * 1024 * 1024 + 1) })).body.error).toBe('image_too_large');
    expect(files()).toEqual([]);
    expect((await upload(cashier, { order_id: String(id), method: 'CBE', image: big(8 * 1024 * 1024) })).body.ok).toBe(true);
  });

  it('answers upload_dir_unwritable when the storage folder cannot be created', async () => {
    const blocker = path.join(app.config.storageDir, '..', 'blocker');
    writeFileSync(blocker, 'a file where a folder should be');
    app.config.storageDir = blocker;
    const id = await mine();
    expect(await upload(cashier, { order_id: String(id), method: 'CBE', image: JPEG })).toMatchObject({ status: 400, body: { ok: false, error: 'upload_dir_unwritable' } });
    expect(await rows(id)).toHaveLength(0);
  });

  describe('a retake', () => {
    it('replaces the row for that order and method and deletes the old file', async () => {
      const id = await mine();
      const first = await upload(cashier, { order_id: String(id), method: 'CBE', image: JPEG });
      const oldFile = (await rows(id))[0]!.imagePath;
      app.advance(2);
      const second = await upload(cashier, { order_id: String(id), method: 'CBE', image: PNG });
      expect(second.body.ok).toBe(true);
      expect((second.body.receipt as { id: number }).id).not.toBe((first.body.receipt as { id: number }).id);
      expect(await rows(id)).toHaveLength(1);
      expect((await rows(id))[0]!.imagePath).not.toBe(oldFile);
      expect(files()).toEqual([(await rows(id))[0]!.imagePath]);
    });

    it('keeps one receipt per method, so a second method does not replace the first', async () => {
      const id = await mine();
      await upload(cashier, { order_id: String(id), method: 'CBE', image: JPEG });
      await upload(cashier, { order_id: String(id), method: 'Telebirr', image: JPEG });
      expect((await rows(id)).map((r) => r.method).sort()).toEqual(['CBE', 'Telebirr']);
      expect(files()).toHaveLength(2);
    });

    it('leaves the old photo and row alone when the new one is refused', async () => {
      const id = await mine();
      await upload(cashier, { order_id: String(id), method: 'CBE', image: JPEG });
      const old = (await rows(id))[0]!;
      expect((await upload(cashier, { order_id: String(id), method: 'CBE', image: GIF })).body.error).toBe('bad_image_type');
      expect(await rows(id)).toEqual([old]);
      expect(files()).toEqual([old.imagePath]);
    });

    it('records the order total as it is at the time of the retake', async () => {
      const id = await mine();
      await upload(cashier, { order_id: String(id), method: 'CBE', image: JPEG });
      await app.db.update(orders).set({ grandTotalCents: 120000 }).where(eq(orders.id, id));
      await upload(cashier, { order_id: String(id), method: 'CBE', image: JPEG });
      expect((await rows(id))[0]!.expectedAmountCents).toBe(120000);
    });
  });
});

describe('receipt_submit', () => {
  const submit = (who: Person | null, order_id: number, methods: string[]) => post('receipt_submit', who, { order_id, methods });
  const withReceipt = async (table = '5', method = 'CBE') => {
    const id = await mine(table);
    await upload(netsi, { order_id: String(id), method, image: JPEG });
    return id;
  };

  it('marks the order as sent by the waitress', async () => {
    const id = await withReceipt();
    app.advance(30);
    expect((await submit(netsi, id, ['CBE'])).body).toEqual({ ok: true });
    expect((await app.db.select().from(orders).where(eq(orders.id, id)))[0]).toMatchObject({ receiptSentAt: new Date(T0.getTime() + 30_000).toISOString(), receiptSentBy: 'netsi' });
  });

  it('is for a waitress only: admin, cashier and the kitchen get not_allowed', async () => {
    const id = await withReceipt();
    for (const who of [admin, cashier, kitchen]) expect((await submit(who, id, ['CBE'])).body.error).toBe('not_allowed');
    expect((await submit(null, id, ['CBE'])).body.error).toBe('not_authenticated');
  });

  it('is for her own order only', async () => {
    const id = await withReceipt();
    expect((await submit(addisu, id, ['CBE'])).body.error).toBe('not_allowed');
  });

  it('answers receipt_photo_missing when a listed method has no photo, or nothing is listed', async () => {
    const id = await withReceipt();
    expect((await submit(netsi, id, ['CBE', 'Telebirr'])).body.error).toBe('receipt_photo_missing');
    expect((await submit(netsi, id, [])).body.error).toBe('receipt_photo_missing');
    expect((await submit(netsi, await mine('6'), ['CBE'])).body.error).toBe('receipt_photo_missing');
    expect((await app.db.select().from(orders).where(eq(orders.id, id)))[0]!.receiptSentAt).toBeNull();
  });

  it('answers receipt_not_needed for a table that is exempt or a method that needs no receipt', async () => {
    await setSetting(app, 'no_receipt_names', 'Beu, Lomi');
    const exempt = await mine('Lomi 8824');
    expect((await submit(netsi, exempt, ['CBE'])).body.error).toBe('receipt_not_needed');
    const id = await withReceipt('7');
    expect((await submit(netsi, id, ['Cash'])).body.error).toBe('receipt_not_needed');
  });

  it('answers order_not_found_or_completed for a closed or unknown order', async () => {
    const done = await addOrder(app, { status: 'completed', waiterId: netsi.id });
    expect((await submit(netsi, done, ['CBE'])).body.error).toBe('order_not_found_or_completed');
    expect((await submit(netsi, 9999, ['CBE'])).body.error).toBe('order_not_found_or_completed');
  });
});
