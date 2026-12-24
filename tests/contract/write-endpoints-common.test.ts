import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { callLegacy, createTestApp, type TestApp } from '../helpers/app';
import { addAndLogin, type Person } from '../helpers/people';

let app: TestApp;
let admin: Person;
beforeEach(async () => {
  app = await createTestApp();
  admin = await addAndLogin(app, 'admin', 'admin');
});
afterEach(() => app.cleanup());

const POST_ONLY = [
  'manual_order', 'update_order', 'delete_order', 'complete_order', 'receipt_upload', 'receipt_submit',
  'toggle_stock', 'toggle_public', 'kds_menu_settings', 'save_menu_item', 'delete_menu_item',
  'waitress_manual_toggle', 'kds_ready', 'kds_quick_remove', 'staff_manage', 'login_log_delete',
];
const GET_ONLY = ['export_csv', 'menu_image'];

describe('every write endpoint', () => {
  it.each(POST_ONLY)('%s refuses a POST from another origin, before looking at the session', async (name) => {
    for (const origin of ['https://evil.example', null]) {
      const res = await callLegacy(name, { cookie: admin.cookie, origin, body: {} });
      expect(res).toMatchObject({ status: 403, body: { ok: false, error: 'bad_origin' } });
    }
  });

  it.each(POST_ONLY)('%s needs a session', async (name) => {
    expect(await callLegacy(name, { body: {} })).toMatchObject({ status: 401, body: { ok: false, error: 'not_authenticated' } });
  });

  it.each(POST_ONLY)('%s refuses GET', async (name) => {
    expect(await callLegacy(name, { method: 'GET', cookie: admin.cookie })).toMatchObject({ status: 405, body: { error: 'method_not_allowed' } });
  });

  it.each(POST_ONLY.filter((n) => !['receipt_upload', 'save_menu_item'].includes(n)))('%s answers invalid_request to an empty or non-JSON body', async (name) => {
    expect((await callLegacy(name, { cookie: admin.cookie, body: 'not json' })).body.error).toMatch(/^(invalid_request|not_allowed)$/);
  });

  it.each(GET_ONLY)('%s refuses POST', async (name) => {
    expect((await callLegacy(name, { cookie: admin.cookie, body: {} })).status).toBe(405);
  });
});
