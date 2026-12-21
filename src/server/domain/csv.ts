/** CSV export of completed orders for a range of Addis days (`export_csv`). */
import { and, asc, gte, inArray, lt, eq } from 'drizzle-orm';
import { orderItems, orders } from '../../db/schema';
import type { AppContext } from '../context';
import { DomainError } from './errors';
import { addisDateTime, addisDayStart, DAY_LENGTH_MS } from './time';

export const MAX_EXPORT_DAYS = 366;

const FORMULA_START = /^[=+\-@\t\r]/;

/**
 * One CSV cell. A text cell that a spreadsheet could read as a formula
 * (`=`, `+`, `-`, `@`, tab or CR first) gets a leading `'`. Quotes are doubled
 * and a cell with a comma, quote or line break is wrapped in quotes.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export const CSV_HEADER = ['Time', 'Table', 'Items', 'Payment', 'Tip', 'Tip To', 'Waiter', 'Staff', 'Total', 'Method 1', 'Amount 1', 'Method 2', 'Amount 2'];

export interface CsvExport {
  fileName: string;
  body: string;
}

/** Completed orders whose completion falls on the Addis days `start` to `end` (both included), oldest first. */
export function exportOrdersCsv(app: AppContext, start: string, end: string): CsvExport {
  const from = addisDayStart(start);
  const to = addisDayStart(end);
  if (!from || !to || to < from) throw new DomainError('bad_dates');
  const days = Math.round((to.getTime() - from.getTime()) / DAY_LENGTH_MS) + 1;
  if (days > MAX_EXPORT_DAYS) throw new DomainError('range_too_long');
  const until = new Date(to.getTime() + DAY_LENGTH_MS);

  const rows = app.db
    .select()
    .from(orders)
    .where(and(eq(orders.status, 'completed'), gte(orders.completedAt, from.toISOString()), lt(orders.completedAt, until.toISOString())))
    .orderBy(asc(orders.completedAt), asc(orders.id))
    .all();

  const itemsByOrder = new Map<number, string[]>();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((o) => o.id);
    const items = app.db.select().from(orderItems).where(inArray(orderItems.orderId, chunk)).orderBy(asc(orderItems.id)).all();
    for (const it of items) {
      const list = itemsByOrder.get(it.orderId) ?? [];
      list.push(`${it.quantity}x ${it.itemName}`);
      itemsByOrder.set(it.orderId, list);
    }
  }

  const lines = [CSV_HEADER.map(csvCell).join(',')];
  for (const o of rows) {
    lines.push(
      [
        addisDateTime(o.completedAt),
        o.tableNo,
        (itemsByOrder.get(o.id) ?? []).join('; '),
        o.paymentMethods,
        o.tipCents / 100,
        o.tipWaiter,
        o.waiterName,
        o.completedByName,
        o.grandTotalCents / 100,
        o.paymentMethod1,
        o.paymentAmount1Cents === null ? null : o.paymentAmount1Cents / 100,
        o.paymentMethod2,
        o.paymentAmount2Cents === null ? null : o.paymentAmount2Cents / 100,
      ]
        .map(csvCell)
        .join(','),
    );
  }
  // UTF-8 byte order mark so Excel reads the Amharic and other non-ASCII names correctly.
  return { fileName: `origin-orders-${start}-to-${end}.csv`, body: `\uFEFF${lines.join('\r\n')}\r\n` };
}
