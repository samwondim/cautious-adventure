/**
 * The global search (PORT_PLAN.md section 27): orders, staff and menu items by what was typed. Each group is kept to
 * its roles here, whatever the screen shows, and only the fields the palette prints leave the server.
 */
import { and, asc, desc, eq, exists, ilike, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { menuItems, orderItems, orders, staff, type StaffRole } from '../../db/schema';
import { readTransaction } from '../../db/client';
import {
  isSearchable,
  normalizeQuery,
  SEARCH_GROUP_LIMIT,
  SEARCH_MENU_ROLES,
  SEARCH_ORDER_ROLES,
  SEARCH_ROLES,
  SEARCH_STAFF_ROLES,
  SEARCH_TEXT_MIN,
  type SearchMenuItem,
  type SearchOrder,
  type SearchResponse,
  type SearchStaff,
} from '../../lib/search';
import type { AppContext } from '../context';
import { DomainError } from './errors';
import { addisDayOf } from './reports/range';
import type { Executor } from './tx';

interface Viewer {
  id: number;
  role: StaffRole;
}

/** `%`, `_` and `\` typed by a person mean themselves in a LIKE pattern. */
export const escapeLike = (text: string): string => text.replace(/[\\%_]/g, '\\$&');

/**
 * `1234` is an order number or a whole table label, `#1234` an order number (or a label written that way); other text is
 * the start of a table label.
 * Only orders some screen shows: an open one with no items is on no screen, nor is a completed one with no time.
 */
async function findOrders(db: Executor, query: string): Promise<SearchOrder[]> {
  const digits = /^#?(\d{1,15})$/.exec(query)?.[1];
  const byNumber = digits ? eq(orders.id, Number(digits)) : undefined;
  const byTable = ilike(orders.tableNo, /^#?\d+$/.test(query) ? escapeLike(query) : `${escapeLike(query)}%`);
  const shown = or(
    and(eq(orders.status, 'completed'), isNotNull(orders.completedAt)),
    eq(orders.status, 'cancelled'),
    and(eq(orders.status, 'pending'), exists(db.select({ one: sql`1` }).from(orderItems).where(eq(orderItems.orderId, orders.id)))),
  );
  const rows = await db
    .select({ id: orders.id, tableNo: orders.tableNo, total: orders.grandTotalCents, status: orders.status, createdAt: orders.createdAt, completedAt: orders.completedAt, cancelledAt: orders.cancelledAt })
    .from(orders)
    .where(and(or(byNumber, byTable), shown))
    // The order with that very number first, then the newest.
    .orderBy(...(byNumber ? [desc(sql`${byNumber}`)] : []), desc(orders.createdAt), desc(orders.id))
    .limit(SEARCH_GROUP_LIMIT);
  return rows.map((o) => {
    const at = (o.status === 'completed' ? o.completedAt : o.status === 'cancelled' ? o.cancelledAt : null) ?? o.createdAt;
    return { id: o.id, table_no: o.tableNo, amount_cents: o.total, status: o.status, at, day: addisDayOf(at) };
  });
}

async function findStaff(db: Executor, query: string): Promise<SearchStaff[]> {
  return await db
    .select({ id: staff.id, name: staff.name, role: staff.role, active: staff.active })
    .from(staff)
    .where(and(isNull(staff.deletedAt), ilike(staff.name, `%${escapeLike(query)}%`)))
    .orderBy(desc(staff.active), asc(sql`lower(${staff.name})`), asc(staff.id))
    .limit(SEARCH_GROUP_LIMIT);
}

async function findMenu(db: Executor, query: string): Promise<SearchMenuItem[]> {
  const rows = await db
    .select({ id: menuItems.id, name: menuItems.name, category: menuItems.category, priceCents: menuItems.priceCents })
    .from(menuItems)
    .where(and(isNull(menuItems.deletedAt), ilike(menuItems.name, `%${escapeLike(query)}%`)))
    .orderBy(asc(sql`lower(${menuItems.name})`), asc(menuItems.id))
    .limit(SEARCH_GROUP_LIMIT);
  return rows.map((m) => ({ id: m.id, name: m.name, category: m.category, price_cents: m.priceCents }));
}

export async function searchAll(app: AppContext, viewer: Viewer, raw: string): Promise<SearchResponse> {
  if (!SEARCH_ROLES.includes(viewer.role)) throw new DomainError('not_allowed');
  const query = normalizeQuery(raw);
  if (!isSearchable(query)) return { orders: [], staff: [], menu: [] };
  // Names need two characters even when they are digits: one digit is only an order or a table.
  const names = query.length >= SEARCH_TEXT_MIN;
  return readTransaction(app.db, async (db) => ({
    orders: SEARCH_ORDER_ROLES.includes(viewer.role) ? await findOrders(db, query) : [],
    staff: names && SEARCH_STAFF_ROLES.includes(viewer.role) ? await findStaff(db, query) : [],
    menu: names && SEARCH_MENU_ROLES.includes(viewer.role) ? await findMenu(db, query) : [],
  }));
}
