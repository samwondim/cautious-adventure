import Link from 'next/link';
import type { ReactNode } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { cn } from '@/lib/utils';

export interface Column<Row> {
  key: string;
  header: string;
  render: (row: Row) => ReactNode;
  align?: 'left' | 'right';
  /** A nice-to-have column: it drops out when the card is narrow (a container query on the card, not the viewport). */
  optional?: boolean;
  /** Screen-reader-only header for a column of buttons. */
  srOnlyHeader?: boolean;
  className?: string;
}

/**
 * The one table (PORT_PLAN.md 18.3.4): sticky header, 48px rows, hairline separators, figures right-aligned,
 * optional columns that drop on narrow cards, and an empty state that says what is filtered and how to clear it.
 */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  rowClassName,
  rowAttrs,
  empty,
  maxHeight = true,
}: {
  caption: string;
  columns: Column<Row>[];
  rows: Row[];
  rowKey: (row: Row) => string | number;
  rowClassName?: (row: Row) => string | undefined;
  rowAttrs?: (row: Row) => Record<string, string | undefined>;
  empty: { message: string; clearHref?: string; clearLabel?: string };
  maxHeight?: boolean;
}) {
  const hide = (c: Column<Row>) => (c.optional ? 'hidden @2xl/card:table-cell' : undefined);
  const align = (c: Column<Row>) => (c.align === 'right' ? 'text-right whitespace-nowrap tabular-nums' : undefined);
  return (
    <div className="@container/card overflow-hidden rounded-card border border-line-2 bg-card shadow-card">
      <div className={cn('overflow-auto', maxHeight && 'max-h-[70vh] print:max-h-none')}>
        <Table>
          <caption className="sr-only">{caption}</caption>
          <TableHeader>
            <TableRow className="h-10 hover:bg-transparent">
              {columns.map((c) => (
                <TableHead key={c.key} scope="col" className={cn(align(c), hide(c), c.className)}>
                  {c.srOnlyHeader ? <span className="sr-only">{c.header}</span> : c.header}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="h-auto hover:bg-transparent">
                <TableCell colSpan={columns.length} className="px-4 py-8 text-center text-[13px] text-muted">
                  {empty.message}
                  {empty.clearHref && (
                    <>
                      {' '}
                      <Link href={empty.clearHref} className="text-accent underline underline-offset-2">
                        {empty.clearLabel ?? 'Clear the filter'}
                      </Link>
                      .
                    </>
                  )}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={rowKey(row)} className={rowClassName?.(row)} {...rowAttrs?.(row)}>
                  {columns.map((c) => (
                    <TableCell key={c.key} className={cn(align(c), hide(c), c.className)}>
                      {c.render(row)}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
