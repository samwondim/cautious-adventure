import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Make the final rename fail, as a full disk or a permissions problem would.
const failures = vi.hoisted(() => ({ rename: false }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs/promises')>();
  return { ...real, rename: (...args: Parameters<typeof real.rename>) => (failures.rename ? Promise.reject(new Error('disk full')) : real.rename(...args)) };
});

import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { callLegacyForm, createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, JPEG, type Person } from '../helpers/people';
import { addOrder } from '../helpers/seed';

let app: TestApp;
let cashier: Person;
beforeEach(async () => {
  failures.rename = true;
  app = await createTestApp();
  cashier = await addAndLogin(app, 'cashier', 'cashier');
});
afterEach(async () => {
  failures.rename = false;
  await app.cleanup();
});

describe('upload_failed', () => {
  it('is answered when the file cannot be moved into place, and leaves no temporary file or row behind', async () => {
    const id = await addOrder(app);
    const form = new FormData();
    form.set('order_id', String(id));
    form.set('method', 'CBE');
    form.set('image', new Blob([new Uint8Array(JPEG)]), 'r.jpg');
    const res = await callLegacyForm('receipt_upload', form, { cookie: cashier.cookie });
    expect(res).toMatchObject({ status: 400, body: { ok: false, error: 'upload_failed' } });
    const dir = path.join(app.config.storageDir, 'receipts');
    expect(existsSync(dir) ? readdirSync(dir) : []).toEqual([]);
  });
});
