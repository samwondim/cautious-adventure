/**
 * Dispatcher for the legacy `api/<name>.php` URLs (rewritten to
 * `/api/legacy/<name>`). Each endpoint lives in its own module; add new ones to
 * `endpoints`. The CSRF check and error handling are applied here, once.
 */
import { isSameOrigin, isStateChanging } from '../auth/csrf';
import { jsonError } from '../auth/http';
import type { AppContext } from '../context';
import { clear_request } from './clear_request';
import { get_completed } from './get_completed';
import { get_menu } from './get_menu';
import { get_orders } from './get_orders';
import { get_requests } from './get_requests';
import { get_waiters } from './get_waiters';
import { kds_orders } from './kds_orders';
import { kds_recent } from './kds_recent';
import { login } from './login';
import { logout } from './logout';
import { receipt_image } from './receipt_image';
import { manual_order } from './manual_order';
import { update_order } from './update_order';
import { delete_order } from './delete_order';
import { complete_order } from './complete_order';
import { receipt_upload } from './receipt_upload';
import { receipt_submit } from './receipt_submit';
import { toggle_stock } from './toggle_stock';
import { toggle_public } from './toggle_public';
import { kds_menu_settings } from './kds_menu_settings';
import { save_menu_item } from './save_menu_item';
import { delete_menu_item } from './delete_menu_item';
import { menu_image } from './menu_image';
import { whoami } from './whoami';
import { waitress_manual_toggle } from './waitress_manual_toggle';
import { no_receipt_names } from './no_receipt_names';
import { kds_ready } from './kds_ready';
import { kds_quick_remove } from './kds_quick_remove';
import { staff_manage } from './staff_manage';
import { login_log_delete } from './login_log_delete';
import { export_csv } from './export_csv';
import { backup_download } from './backup_download';
import { reset } from './reset';
import type { LegacyEndpoint, LegacyMethod } from './types';
import { errorMessage } from '../errors';

export const endpoints: Readonly<Record<string, LegacyEndpoint>> = {
  login,
  logout,
  whoami,
  get_menu,
  get_orders,
  get_completed,
  get_requests,
  clear_request,
  get_waiters,
  kds_orders,
  kds_recent,
  receipt_image,
  manual_order,
  update_order,
  delete_order,
  complete_order,
  receipt_upload,
  receipt_submit,
  toggle_stock,
  toggle_public,
  kds_menu_settings,
  save_menu_item,
  delete_menu_item,
  menu_image,
  waitress_manual_toggle,
  no_receipt_names,
  kds_ready,
  kds_quick_remove,
  staff_manage,
  login_log_delete,
  export_csv,
  backup_download,
  reset,
};

export async function dispatchLegacy(app: AppContext, req: Request, name: string): Promise<Response> {
  if (!/^[a-z0-9_]+$/.test(name) || !Object.hasOwn(endpoints, name)) return jsonError('not_found');
  const endpoint = endpoints[name]!;

  const handler = endpoint[req.method as LegacyMethod];
  if (!handler) {
    const allow = (Object.keys(endpoint) as LegacyMethod[]).join(', ');
    return jsonError('method_not_allowed', {}, { headers: { Allow: allow } });
  }
  if (isStateChanging(req.method) && !isSameOrigin(app, req)) return jsonError('bad_origin');

  try {
    return await handler({ app, req, endpoint: name });
  } catch (err) {
    console.error(`legacy endpoint ${name} failed:`, errorMessage(err));
    return jsonError('server_error');
  }
}
