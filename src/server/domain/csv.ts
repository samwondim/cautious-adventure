/** CSV export of completed orders for a range of Addis days (`export_csv`). */
import { readTransaction } from '../../db/client';
import { asc, inArray } from 'drizzle-orm';
import { orderItems } from '../../db/schema';
import type { AppContext } from '../context';
import type { Executor } from './tx';
import { completedOrdersInRange, MAX_RANGE_DAYS, parseDayRange, type DayRange } from './reports/range';
import { addisDateTime } from './time';

export const MAX_EXPORT_DAYS = MAX_RANGE_DAYS;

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
export async function exportOrdersCsv(app: AppContext, start: string, end: string): Promise<CsvExport> {
  const range = parseDayRange(start, end);
  return readTransaction(app.db, (db) => buildCsv(db, range, start, end));
}

async function buildCsv(db: Executor, range: DayRange, start: string, end: string): Promise<CsvExport> {
  const rows = await completedOrdersInRange(db, range);

  const itemsByOrder = new Map<number, string[]>();
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((o) => o.id);
    const items = await db.select().from(orderItems).where(inArray(orderItems.orderId, chunk)).orderBy(asc(orderItems.id));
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
