/**
 * The global search (PORT_PLAN.md section 27): what the server is asked, what it answers, and the grouped list the
 * palette shows. Shared by the route and the palette, and free of React.
 */
import type { StaffRole } from '../db/schema';
import { formatBirr, formatDateTime } from './format';
import { navFor, ROLE_LABEL, type NavItem } from './nav';
import { queryString } from './query';

/** Who has the search. The waitress and kitchen accounts do not. */
export const SEARCH_ROLES: readonly StaffRole[] = ['admin', 'cashier'];
export const SEARCH_ORDER_ROLES: readonly StaffRole[] = ['admin', 'cashier'];
export const SEARCH_STAFF_ROLES: readonly StaffRole[] = ['admin'];
/** The menu manager is on the cashier screen for the Super Admin only (PORT_PLAN.md 20.4 C3). */
export const SEARCH_MENU_ROLES: readonly StaffRole[] = ['admin'];

export const SEARCH_QUERY_MAX = 100;
export const SEARCH_TEXT_MIN = 2;
export const SEARCH_GROUP_LIMIT = 5;
export const SEARCH_DEBOUNCE_MS = 150;

export interface SearchOrder {
  id: number;
  table_no: string;
  amount_cents: number;
  status: 'pending' | 'completed' | 'cancelled';
  /** When it was completed or cancelled, or placed while still open. */
  at: string;
  /** The Addis day of `at`: the daily report that lists a finished order. */
  day: string;
}

export interface SearchStaff {
  id: number;
  name: string;
  role: StaffRole;
  active: boolean;
}

export interface SearchMenuItem {
  id: number;
  name: string;
  category: string;
  price_cents: number;
}

export interface SearchResponse {
  orders: SearchOrder[];
  staff: SearchStaff[];
  menu: SearchMenuItem[];
}

export function normalizeQuery(raw: string): string {
  return raw
    .replace(/\p{Cc}/gu, ' ')
    .trim()
    .slice(0, SEARCH_QUERY_MAX)
    .trim();
}

/** A number is worth asking about from its first digit (order 7, table 5); text needs two characters. */
export function isSearchable(query: string): boolean {
  return /^#?\d+$/.test(query) || query.length >= SEARCH_TEXT_MIN;
}

/** The pages of the role whose name or keywords hold every word typed; all of them for an empty query. */
export function matchPages(role: StaffRole, raw: string): NavItem[] {
  const { groups, footer } = navFor(role);
  const words = normalizeQuery(raw).toLowerCase().split(/\s+/).filter(Boolean);
  return [...groups.flatMap((g) => g.items), ...footer].filter((item) => {
    const text = [item.label, ...(item.keywords ?? [])].join(' ').toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

export interface SearchOption {
  /** Unique across the groups. */
  key: string;
  href: string;
  title: string;
  detail?: string;
  meta?: string;
}

export interface SearchGroup {
  id: 'pages' | 'orders' | 'staff' | 'menu';
  label: string;
  options: SearchOption[];
}

const ORDER_STATUS_LABEL: Record<SearchOrder['status'], string> = { pending: 'Open', completed: 'Completed', cancelled: 'Cancelled' };

/** Where an order is shown: an open one on the cashier screen, a finished one in the daily report of its day. */
export function orderHref(order: SearchOrder): string {
  return order.status === 'pending' ? '/cashier' : `/reports/daily${queryString({ start: order.day, end: order.day, order: order.id })}`;
}

/** The list the palette shows. The server already keeps each group to its roles; this never shows more than that. */
export function searchGroups(role: StaffRole, query: string, found: SearchResponse | null): SearchGroup[] {
  if (!SEARCH_ROLES.includes(role)) return [];
  const groups: SearchGroup[] = [
    { id: 'pages', label: 'Pages', options: matchPages(role, query).map((p) => ({ key: `page:${p.href}`, href: p.href, title: p.label })) },
  ];
  if (found && SEARCH_ORDER_ROLES.includes(role)) {
    groups.push({
      id: 'orders',
      label: 'Orders',
      options: found.orders.map((o) => ({
        key: `order:${o.id}`,
        href: orderHref(o),
        title: `Order #${o.id}, table ${o.table_no}`,
        detail: `${ORDER_STATUS_LABEL[o.status]} \u00b7 ${formatDateTime(o.at, true)}`,
        meta: formatBirr(o.amount_cents),
      })),
    });
  }
  if (found && SEARCH_STAFF_ROLES.includes(role)) {
    groups.push({
      id: 'staff',
      label: 'Staff',
      options: found.staff.map((s) => ({ key: `staff:${s.id}`, href: `/admin/staff?staff=${s.id}`, title: s.name, detail: `${ROLE_LABEL[s.role]}${s.active ? '' : ', inactive'}` })),
    });
  }
  if (found && SEARCH_MENU_ROLES.includes(role)) {
    groups.push({
      id: 'menu',
      label: 'Menu items',
      options: found.menu.map((m) => ({ key: `menu:${m.id}`, href: `/cashier?menu=${m.id}`, title: m.name, detail: m.category, meta: formatBirr(m.price_cents) })),
    });
  }
  return groups.filter((g) => g.options.length > 0);
}
