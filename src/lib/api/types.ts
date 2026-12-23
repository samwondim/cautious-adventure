/**
 * The shapes of `/api/v1` (PORT_PLAN.md section 20.5). Shared by the route handlers and the screens, so a change to a
 * field is a compile error on both sides. Money is integer cents (`*_cents`); times are ISO strings with an offset.
 * The server never reads a total from the client: the amounts in a request are what the person typed, and the server
 * compares them with its own sum.
 */

export type KdsStatus = 'none' | 'pending' | 'ready';
export type Role = 'admin' | 'cashier' | 'waitress' | 'kitchen';

export interface ApiOrderItem {
  id: number;
  item_name: string;
  price_cents: number;
  quantity: number;
  kds_status: KdsStatus;
}

export interface ApiOrder {
  id: number;
  table_no: string;
  created_at: string;
  age_seconds: number;
  source: string;
  waiter_name: string | null;
  needs_receipt: boolean;
  receipt_sent_at: string | null;
  receipt_sent_by: string | null;
  receipts: { id: number; method: string }[];
  items: ApiOrderItem[];
  /** Sum of the item lines, computed by the server. */
  total_cents: number;
}

export interface OrdersResponse {
  waitress_manual: boolean;
  orders: ApiOrder[];
}

export interface ApiCompletedOrder {
  id: number;
  table_no: string;
  waiter_name: string | null;
  completed_at: string | null;
}

export interface ApiMenuItem {
  id: number;
  name: string;
  price_cents: number;
  category: string;
  description: string;
  /** A path on this site, or null. */
  image: string | null;
  in_stock: boolean;
  show_public: boolean;
  kds_enabled: boolean;
  kds_color: string | null;
  /** False for a category that never goes to the kitchen (drinks). */
  category_sends_to_kitchen: boolean;
}

export interface ApiMenuCategory {
  name: string;
  sort_order: number;
  sends_to_kitchen: boolean;
}

export interface MenuResponse {
  items: ApiMenuItem[];
  /** In display order. A category that is not listed sorts last, by name. */
  categories: ApiMenuCategory[];
}

export interface ApiRequestPill {
  id: number;
  type: string;
  table_no: string;
}

export interface ApiWaiter {
  id: number;
  name: string;
}

export interface ApiPaymentMethod {
  name: string;
  needs_receipt: boolean;
  icon: string | null;
}

export interface ApiCustomItem {
  name: string;
  price_cents: number;
}

export interface ConfigResponse {
  payment_methods: ApiPaymentMethod[];
  custom_items: ApiCustomItem[];
  reject_window_seconds: number;
}

export interface ApiKdsItem {
  id: number;
  item_name: string;
  quantity: number;
  kds_status: KdsStatus;
  kds_color: string | null;
  wait_seconds: number;
}

export interface ApiKdsOrder {
  id: number;
  table_no: string;
  created_at: string;
  age_seconds: number;
  waiter_name: string | null;
  items: ApiKdsItem[];
}

export interface ApiKdsRecent {
  id: number;
  table_no: string;
  waiter_name: string | null;
  ready_at: string;
  ago_seconds: number;
  can_undo: boolean;
  items: { id: number; item_name: string; quantity: number }[];
}

/** A line of a cart as the server reads it: a menu item by id, or a custom line by name. The price is never sent. */
export interface CartLineInput {
  menu_item_id: number | null;
  name?: string;
  quantity: number;
}

export interface ManualOrderRequest {
  table_no: string;
  items: CartLineInput[];
  waiter_id: number;
}

export interface CompleteOrderRequest {
  methods: string[];
  amounts_cents: number[];
  tip_cents: number;
  tip_note: string;
  tip_waiter: string;
}

/** A refusal: the legacy error code, plus whatever extra fields that code carries. */
export interface ApiFailure {
  ok: false;
  error: string;
  [extra: string]: unknown;
}

export type ApiSuccess<T extends object = object> = { ok: true } & T;
export type ApiResult<T extends object = object> = ApiSuccess<T> | ApiFailure;
