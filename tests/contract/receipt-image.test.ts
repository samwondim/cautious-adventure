import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { paymentReceipts } from '../../src/db/schema';
import { callLegacy, callLegacyRaw, cookieFrom, loginCall, createTestApp, type TestApp } from '../helpers/app';
import { addOrder, addReceipt } from '../helpers/seed';

let app: TestApp;
let storage: string;
const ck: Record<string, string> = {};
const id: Record<string, number> = {};
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);

async function addAndLogin(name: string, role: 'admin' | 'cashier' | 'waitress' | 'kitchen') {
  id[name] = await app.addStaff({ name, pin: '1234', role });
  ck[name] = cookieFrom((await loginCall(name, '1234')).setCookie);
}

beforeEach(async () => {
  storage = mkdtempSync(path.join(tmpdir(), 'origin-storage-'));
  mkdirSync(path.join(storage, 'receipts'));
  app = await createTestApp({ storageDir: storage });
  for (const [n, r] of [['admin', 'admin'], ['cashier', 'cashier'], ['netsi', 'waitress'], ['addisu', 'waitress'], ['kitchen', 'kitchen']] as const) await addAndLogin(n, r);
});
afterEach(async () => {
  await app.cleanup();
  rmSync(storage, { recursive: true, force: true });
});

const fetchImage = (receiptId: number | string, who: string | null) =>
  callLegacyRaw('receipt_image', { method: 'GET', query: `id=${receiptId}`, cookie: who ? ck[who]! : null });

async function receiptFor(waiter: string, file = 'rc_20261215_110940_8635f4a5b704.jpg', write = true): Promise<number> {
  const order = await addOrder(app, { waiterId: id[waiter], waiterName: waiter });
  if (write) writeFileSync(path.join(storage, 'receipts', file), JPEG);
  return await addReceipt(app, order, id[waiter]!, 'CBE', file);
}

describe('receipt_image', () => {
  it('streams the photo with the right headers to admin, cashier and the owning waitress', async () => {
    const rc = await receiptFor('netsi');
    for (const who of ['admin', 'cashier', 'netsi']) {
      const res = await fetchImage(rc, who);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('image/jpeg');
      expect(res.headers.get('cache-control')).toBe('private');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('content-length')).toBe(String(JPEG.length));
      expect(Buffer.from(await res.arrayBuffer()).equals(JPEG)).toBe(true);
    }
  });

  it('refuses a waitress another waitress\'s receipt, and the refusal reveals nothing', async () => {
    const rc = await receiptFor('netsi');
    const res = await callLegacy('receipt_image', { method: 'GET', query: `id=${rc}`, cookie: ck.addisu });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ ok: false, error: 'not_allowed' });
  });

  it('is refused to the kitchen account and to anyone without a session', async () => {
    const rc = await receiptFor('netsi');
    expect((await fetchImage(rc, 'kitchen')).status).toBe(403);
    expect((await fetchImage(rc, null)).status).toBe(401);
  });

  it('returns not_found for an unknown id, a bad id, and a row whose file is gone', async () => {
    const gone = await receiptFor('netsi', 'rc_missing.jpg', false);
    for (const idParam of [999, gone, 'abc', '', '0', '-1', '1.5']) {
      const res = await fetchImage(idParam, 'admin');
      expect(res.status, String(idParam)).toBe(404);
      expect(await res.json()).toEqual({ ok: false, error: 'not_found' });
    }
  });

  it('never opens a stored path outside the receipts folder, or a type that is not an image', async () => {
    writeFileSync(path.join(storage, 'secret.jpg'), JPEG);
    writeFileSync(path.join(storage, 'receipts', 'notes.txt'), 'x');
    const order = await addOrder(app);
    for (const bad of ['../secret.jpg', '/etc/passwd', 'sub/rc.jpg', 'notes.txt', '..%2Fsecret.jpg']) {
      const rc = (await app.db.insert(paymentReceipts).values({ orderId: order, method: 'CBE', imagePath: bad, expectedAmountCents: 1, capturedById: id.admin!, capturedByName: 'x' }).returning({ id: paymentReceipts.id }))[0]!.id;
      expect((await fetchImage(rc, 'admin')).status, bad).toBe(404);
    }
  });

  it('serves png and webp with their own types', async () => {
    const order = await addOrder(app);
    for (const [file, type] of [['a.png', 'image/png'], ['b.webp', 'image/webp'], ['c.JPEG', 'image/jpeg']] as const) {
      writeFileSync(path.join(storage, 'receipts', file), JPEG);
      const rc = await addReceipt(app, order, id.admin!, 'CBE', file);
      expect((await fetchImage(rc, 'cashier')).headers.get('content-type')).toBe(type);
    }
  });

  it('ignores any path-like parameter: only the receipt id selects a file', async () => {
    const rc = await receiptFor('netsi');
    const res = await callLegacyRaw('receipt_image', { method: 'GET', query: `id=${rc}&path=../../etc/passwd&file=x`, cookie: ck.admin });
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(JPEG)).toBe(true);
  });
});
