/** The `/api/v1` route table (PORT_PLAN.md 20.5). Each route has the roles of the legacy endpoint it mirrors. */
import { z } from 'zod';
import { ALL_ROLES } from '../auth/guard';
import { jsonError } from '../auth/http';
import { idleTimeoutSeconds } from '../auth/sessions';
import { MAX_IMAGE_BYTES } from '../domain/images';
import { exportOrdersCsv } from '../domain/csv';
import { listKitchenOrders, listRecentlyReady } from '../domain/kds';
import { setKitchenReady } from '../domain/kds-writes';
import { deleteMenuItem, saveMenuItem, setKdsSettings, toggleStock, togglePublic } from '../domain/menu-writes';
import { addItemsToOrder, completeOrder, placeManualOrder, reduceItemQuantity, rejectOrder, removeOrderItem } from '../domain/order-writes';
import { listCompletedToday } from '../domain/orders';
import { openReceiptImage } from '../domain/receipt-files';
import { searchAll } from '../domain/search';
import { submitReceipts, uploadReceipt } from '../domain/receipt-writes';
import { clearRequest, listOpenRequests, listWaiters } from '../domain/requests';
import { masterReset } from '../domain/reset';
import { readNoReceiptNames, saveNoReceiptNames, setWaitressManualOrder } from '../domain/settings-writes';
import { field, parseForm } from '../legacy/support';
import { liveResponse } from '../live/response';
import { configV1, menuV1, ordersV1 } from './read-models';
import { route, type V1Route } from './router';

const FORM_OVERHEAD_BYTES = 64 * 1024;

const ALL_SCREEN = ['admin', 'cashier', 'waitress'] as const;
const STAFF_DESK = ['admin', 'cashier'] as const;
const KITCHEN_SCREEN = ['admin', 'cashier', 'kitchen'] as const;

const cartLine = z.object({
  menu_item_id: z.number().int().nullable(),
  name: z.string().max(100).optional(),
  quantity: z.number().int(),
});

export const v1Routes: readonly V1Route[] = [
  // ---- live updates: a stream of version numbers, after which the screens refetch (section 22) ----
  route({ method: 'GET', path: 'live', endpoint: 'live', roles: ALL_ROLES, run: ({ app, call, staff, query }) => liveResponse(app, call.req, staff, query.get('topics')) }),
  // The screen's "still here", about once a minute: the guard above it is what refreshes the session, because the
  // stream's heartbeat does not (22.6). It answers the idle limit so the screen pings often enough when it is short.
  route({ method: 'POST', path: 'live/ping', endpoint: 'live', roles: ALL_ROLES, run: async ({ app, staff }) => ({ idle_seconds: await idleTimeoutSeconds(app.db, staff.role) }) }),

  // ---- reads polled by the screens ----
  route({ method: 'GET', path: 'config', endpoint: 'get_menu', roles: ALL_SCREEN, run: ({ app }) => configV1(app) }),
  route({ method: 'GET', path: 'orders', endpoint: 'get_orders', roles: ALL_SCREEN, topics: ['orders', 'settings'], run: ({ app, staff }) => ordersV1(app, staff) }),
  route({ method: 'GET', path: 'completed', endpoint: 'get_completed', roles: ALL_SCREEN, topics: ['orders'], run: async ({ app, staff }) => ({ orders: await listCompletedToday(app, staff) }) }),
  route({ method: 'GET', path: 'menu', endpoint: 'get_menu', roles: ALL_SCREEN, topics: ['menu'], run: ({ app }) => menuV1(app) }),
  route({ method: 'GET', path: 'requests', endpoint: 'get_requests', roles: ALL_SCREEN, topics: ['requests'], run: async ({ app }) => ({ requests: await listOpenRequests(app) }) }),
  route({ method: 'GET', path: 'waiters', endpoint: 'get_waiters', roles: STAFF_DESK, topics: ['staff'], run: async ({ app }) => ({ waiters: await listWaiters(app) }) }),
  route({ method: 'GET', path: 'kds/orders', endpoint: 'kds_orders', roles: KITCHEN_SCREEN, topics: ['orders', 'menu'], run: async ({ app }) => ({ orders: await listKitchenOrders(app) }) }),
  route({ method: 'GET', path: 'kds/recent', endpoint: 'kds_recent', roles: KITCHEN_SCREEN, topics: ['orders'], run: async ({ app }) => ({ orders: await listRecentlyReady(app) }) }),
  route({ method: 'GET', path: 'settings/no-receipt-names', endpoint: 'no_receipt_names', roles: ALL_SCREEN, run: async ({ app }) => ({ names: await readNoReceiptNames(app.db) }) }),

  // ---- global search: each group of the answer is kept to its roles inside (section 27) ----
  route({ method: 'GET', path: 'search', endpoint: 'search', roles: STAFF_DESK, run: ({ app, staff, query }) => searchAll(app, staff, query.get('q') ?? '') }),

  // ---- orders ----
  route({
    method: 'POST',
    path: 'orders',
    endpoint: 'manual_order',
    roles: ALL_SCREEN,
    body: z.object({ table_no: z.string().max(200), items: z.array(cartLine), waiter_id: z.number().int().min(0).optional() }),
    run: ({ app, staff, body }) => placeManualOrder(app, staff, { tableNo: body.table_no, items: body.items, waiterId: body.waiter_id ?? 0 }),
  }),
  route({
    method: 'POST',
    path: 'orders/:id/items',
    endpoint: 'update_order',
    roles: ALL_SCREEN,
    body: z.object({ items: z.array(cartLine) }),
    run: ({ app, staff, params, body }) => addItemsToOrder(app, staff, { orderId: params.id!, items: body.items }),
  }),
  route({
    method: 'POST',
    path: 'orders/:id/reject',
    endpoint: 'delete_order',
    roles: STAFF_DESK,
    body: z.object({ admin_pin: z.string().max(20).optional() }),
    run: ({ app, staff, params, body }) => rejectOrder(app, staff, { orderId: params.id!, adminPin: body.admin_pin?.trim() || undefined }),
  }),
  route({
    method: 'POST',
    path: 'orders/:id/complete',
    endpoint: 'complete_order',
    // A waitress reaches the domain rule so she gets `waitress_cannot_complete`, as on the legacy endpoint.
    roles: ALL_SCREEN,
    body: z.object({
      methods: z.array(z.string().max(50)).max(5),
      amounts_cents: z.array(z.number().int()).max(5),
      tip_cents: z.number().int(),
      tip_note: z.string().max(200).default(''),
      tip_waiter: z.string().max(100).default(''),
    }),
    run: ({ app, staff, params, body }) =>
      completeOrder(app, staff, {
        orderId: params.id!,
        methods: body.methods,
        amounts: body.amounts_cents.map((c) => c / 100),
        tip: body.tip_cents / 100,
        tipNote: body.tip_note,
        tipWaiter: body.tip_waiter,
      }),
  }),
  route({
    method: 'POST',
    path: 'orders/:id/receipt-submit',
    endpoint: 'receipt_submit',
    roles: ['waitress'],
    body: z.object({ methods: z.array(z.string().max(50)).max(5) }),
    run: ({ app, staff, params, body }) => submitReceipts(app, staff, { orderId: params.id!, methods: body.methods }),
  }),
  route({
    method: 'POST',
    path: 'orders/:id/receipts',
    endpoint: 'receipt_upload',
    roles: ALL_SCREEN,
    async run({ app, call, staff, params }) {
      const form = await parseForm(call, MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES);
      if (!form.ok) return form.response;
      const method = field(form.data, 'method').trim();
      if (!method) return jsonError('invalid_request');
      const receipt = await uploadReceipt(app, staff, { orderId: params.id!, method, image: form.data.get('image') });
      return { receipt };
    },
  }),
  route({ method: 'POST', path: 'order-items/:id/remove', endpoint: 'update_order', roles: ALL_SCREEN, run: ({ app, staff, params }) => removeOrderItem(app, staff, { orderItemId: params.id! }) }),
  route({
    method: 'POST',
    path: 'order-items/:id/reduce',
    endpoint: 'update_order',
    roles: ALL_SCREEN,
    body: z.object({ quantity: z.number() }),
    run: ({ app, staff, params, body }) => reduceItemQuantity(app, staff, { orderItemId: params.id!, quantity: body.quantity }),
  }),
  route({
    method: 'POST',
    path: 'requests/:id/clear',
    endpoint: 'clear_request',
    roles: ALL_SCREEN,
    // Idempotent, as the legacy endpoint is: clearing a cleared or unknown request still answers ok.
    run: async ({ app, params }) => {
      await clearRequest(app, params.id!);
    },
  }),

  // ---- menu ----
  route({
    method: 'POST',
    path: 'menu',
    endpoint: 'save_menu_item',
    roles: STAFF_DESK,
    async run({ app, call }) {
      const form = await parseForm(call, MAX_IMAGE_BYTES + FORM_OVERHEAD_BYTES);
      if (!form.ok) return form.response;
      const rawId = field(form.data, 'id').trim();
      const id = rawId === '' ? null : Number(rawId);
      if (id !== null && (!Number.isInteger(id) || id < 1)) return jsonError('invalid_request');
      const priceText = field(form.data, 'price').trim();
      return saveMenuItem(app, {
        id,
        name: field(form.data, 'name'),
        price: priceText === '' ? null : priceText,
        category: field(form.data, 'category'),
        description: field(form.data, 'description'),
        showPublic: ['1', 'true', 'on'].includes(field(form.data, 'show_public')),
        image: form.data.get('image'),
      });
    },
  }),
  route({ method: 'POST', path: 'menu/:id/stock', endpoint: 'toggle_stock', roles: STAFF_DESK, run: ({ app, params }) => toggleStock(app, params.id!) }),
  route({ method: 'POST', path: 'menu/:id/public', endpoint: 'toggle_public', roles: STAFF_DESK, run: ({ app, params }) => togglePublic(app, params.id!) }),
  route({
    method: 'POST',
    path: 'menu/:id/kitchen',
    endpoint: 'kds_menu_settings',
    roles: STAFF_DESK,
    body: z.object({ color: z.string().max(20).optional(), enabled: z.boolean().optional() }).refine((b) => b.color !== undefined || b.enabled !== undefined),
    run: ({ app, params, body }) => setKdsSettings(app, params.id!, { color: body.color, enabled: body.enabled }),
  }),
  route({ method: 'POST', path: 'menu/:id/delete', endpoint: 'delete_menu_item', roles: STAFF_DESK, run: ({ app, params }) => deleteMenuItem(app, params.id!) }),

  // ---- settings ----
  route({
    method: 'POST',
    path: 'settings/waitress-orders',
    endpoint: 'waitress_manual_toggle',
    roles: STAFF_DESK,
    body: z.object({ enabled: z.boolean() }),
    run: async ({ app, body }) => {
      await setWaitressManualOrder(app.db, body.enabled);
      return { enabled: body.enabled };
    },
  }),
  route({
    method: 'POST',
    path: 'settings/no-receipt-names',
    endpoint: 'no_receipt_names',
    roles: STAFF_DESK,
    body: z.object({ names: z.string().max(2000) }),
    run: async ({ app, body }) => ({ names: await saveNoReceiptNames(app.db, body.names) }),
  }),

  // ---- kitchen ----
  route({
    method: 'POST',
    path: 'kds/items/:id/ready',
    endpoint: 'kds_ready',
    roles: KITCHEN_SCREEN,
    body: z.object({ ready: z.boolean() }),
    run: ({ app, staff, params, body }) => setKitchenReady(app, staff, { orderItemId: params.id!, ready: body.ready }),
  }),
  route({
    method: 'POST',
    path: 'kds/orders/:id/recall',
    endpoint: 'kds_ready',
    roles: KITCHEN_SCREEN,
    run: ({ app, staff, params }) => setKitchenReady(app, staff, { orderId: params.id!, ready: false }),
  }),

  // ---- files and admin ----
  route({
    method: 'GET',
    path: 'export/orders.csv',
    endpoint: 'export_csv',
    roles: STAFF_DESK,
    async run({ app, query }) {
      const start = query.get('start');
      const end = query.get('end');
      if (!start || !end) return jsonError('bad_dates');
      const file = await exportOrdersCsv(app, start, end);
      return new Response(file.body, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${file.fileName}"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    },
  }),
  route({
    method: 'GET',
    path: 'receipts/:id/image',
    endpoint: 'receipt_image',
    roles: ALL_SCREEN,
    async run({ app, staff, params }) {
      const image = await openReceiptImage(app, staff, params.id!);
      if (!image.ok) return jsonError(image.error);
      return new Response(image.body, {
        headers: { 'Content-Type': image.contentType, 'Content-Length': String(image.size), 'Cache-Control': 'private', 'X-Content-Type-Options': 'nosniff' },
      });
    },
  }),
  route({
    method: 'POST',
    path: 'admin/reset',
    endpoint: 'reset',
    roles: ['admin'],
    body: z.object({ pin: z.string().max(40) }),
    run: ({ app, staff, body }) => masterReset(app, staff, { pin: body.pin }),
  }),
];
