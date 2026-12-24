import { NoValue } from '@/components/origin/NoValue';
import Link from 'next/link';
import { Download } from 'lucide-react';
import { DataTable, type Column } from '@/components/origin/DataTable';
import { FilterGroup } from '@/components/origin/FilterGroup';
import { MetricCard, MetricGrid } from '@/components/origin/MetricCard';
import { PageHeader } from '@/components/origin/PageHeader';
import { PrintButton } from '@/components/origin/PrintButton';
import { RangeFilter } from '@/components/origin/RangeFilter';
import { SectionTitle } from '@/components/origin/SectionTitle';
import { ScrollIntoView } from '@/components/shell/ScrollIntoView';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { errorMessage } from '@/lib/error-messages';
import { formatBirr, formatCount, formatDateTime, formatRange, formatShowing, formatTime } from '@/lib/format';
import { queryString } from '@/lib/query';
import { periodLabel, trendOf } from '@/lib/trend';
import type { CompletedRow, DailyReport } from '@/server/domain/reports/daily';


export function DailyReportView({ report, error }: { report: DailyReport; error: 'bad_dates' | 'range_too_long' | null }) {
  const { range, totals, previous } = report;
  const label = periodLabel(range.days);
  const base = '/reports/daily';
  const csvHref = `/api/export_csv.php${queryString({ start: range.start, end: range.end })}`;
  const hrefFor = (extra: Record<string, string | number | null>) => `${base}${queryString({ start: range.start, end: range.end, ...extra })}`;
  const completed = report.completed;
  const focus = report.focus;
  // The row the page was opened for, marked in whichever of the two order lists holds it.
  const rowAttrs = (list: 'completed' | 'cancelled') => (r: { id: number }) => ({
    'data-order-id': `${list}-${r.id}`,
    'aria-current': focus?.list === list && focus.orderId === r.id ? 'true' : undefined,
  });
  const rowClassName = (list: 'completed' | 'cancelled') => (r: { id: number }) =>
    focus?.list === list && focus.orderId === r.id ? 'bg-hover outline-2 -outline-offset-2 outline-accent' : undefined;

  const columns: Column<CompletedRow>[] = [
    { key: 'time', header: 'Time', render: (r) => <span className="tabular-nums">{range.days === 1 ? formatTime(r.completedAt) : formatDateTime(r.completedAt)}</span> },
    { key: 'table', header: 'Table', render: (r) => <span className="font-semibold">{r.table}</span> },
    { key: 'items', header: 'Items', className: 'min-w-[200px] whitespace-normal', render: (r) => (r.items.length ? r.items.join(', ') : <span className="text-muted">No items</span>) },
    { key: 'payment', header: 'Payment', className: 'whitespace-normal', render: (r) => r.payment ?? <NoValue /> },
    { key: 'tip', header: 'Tip', align: 'right', render: (r) => (r.tipCents ? formatBirr(r.tipCents) : <NoValue />) },
    { key: 'tipTo', header: 'Tip to', optional: true, render: (r) => (r.tipCents && r.tipTo ? <span className="font-semibold text-accent">{r.tipTo}</span> : <NoValue />) },
    { key: 'waiter', header: 'Waiter', optional: true, render: (r) => r.waiter ?? <NoValue /> },
    { key: 'staff', header: 'Staff', render: (r) => <StaffTag name={r.staff} color={r.staffColor} /> },
    { key: 'total', header: 'Total', align: 'right', render: (r) => <span className="font-semibold">{formatBirr(r.totalCents)}</span> },
  ];

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Reports' }, { label: 'Daily' }]}
        title="Daily report"
        scope={`${formatRange(range.start, range.end)}, Addis time \u00b7 ${formatCount(totals.orders)} ${totals.orders === 1 ? 'order' : 'orders'}`}
        actions={
          <>
            <PrintButton />
            <Button asChild>
              <a href={csvHref} download>
                <Download aria-hidden />
                Download CSV
              </a>
            </Button>
          </>
        }
      />
      <RangeFilter action={base} start={range.start} end={range.end} error={error ? errorMessage(error) : null} />
      {focus &&
        (focus.list ? (
          <ScrollIntoView selector={`[data-order-id="${focus.list}-${focus.orderId}"]`} />
        ) : (
          <p role="status" className="mb-4 rounded-control border border-warn-line bg-warn-bg px-3 py-2 text-[13px] text-warn-ink">
            Order #{focus.orderId} is not in this report.
          </p>
        ))}

      <MetricGrid>
        <MetricCard label="Orders" value={formatCount(totals.orders)} trend={trendOf(totals.orders, previous.totals.orders, label)} />
        <MetricCard label="Items sold" value={formatCount(totals.itemsSold)} trend={trendOf(totals.itemsSold, previous.totals.itemsSold, label)} />
        <MetricCard label="Items total" value={formatBirr(totals.itemsTotalCents)} trend={trendOf(totals.itemsTotalCents, previous.totals.itemsTotalCents, label)} />
        <MetricCard label="Tips total" value={formatBirr(totals.tipCents)} trend={trendOf(totals.tipCents, previous.totals.tipCents, label)} />
        <MetricCard label="Grand total" value={formatBirr(totals.grandTotalCents)} trend={trendOf(totals.grandTotalCents, previous.totals.grandTotalCents, label)} />
        <MetricCard label="Rejected / cancelled" value={formatCount(report.cancelled.count)} context={report.cancelled.count ? `${formatBirr(report.cancelled.valueCents)} of items` : 'None in this range'} />
        <MetricCard label="Removed items" value={formatCount(report.removed.count)} context={report.removed.count ? `${formatBirr(report.removed.valueCents)} removed` : 'None in this range'} />
      </MetricGrid>

      <div className="grid gap-4 min-[900px]:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Payments by method</CardTitle>
          </CardHeader>
          {report.byMethod.length === 0 ? (
            <p className="text-[13px] text-muted">No payments recorded in this range.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {report.byMethod.map((m) => (
                <li key={m.method} className="rounded-control border border-line-2 bg-hover px-3 py-1.5 text-[13px]">
                  {m.method} <span className="ml-1 font-bold tabular-nums">{formatBirr(m.cents)}</span>
                  <span className="ml-1 text-muted">({formatCount(m.orders)})</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Tips by staff</CardTitle>
          </CardHeader>
          {report.tipsByStaff.length === 0 ? (
            <p className="text-[13px] text-muted">No tips recorded in this range.</p>
          ) : (
            <ul className="flex flex-wrap gap-2">
              {report.tipsByStaff.map((t) => (
                <li key={t.name} className="rounded-control border border-line-2 bg-hover px-3 py-1.5 text-[13px]">
                  <span className="font-semibold text-accent">{t.name}</span> <span className="ml-1 font-bold tabular-nums">{formatBirr(t.cents)}</span>
                  <span className="ml-1 text-muted">({formatCount(t.orders)})</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <SectionTitle>Items served</SectionTitle>
      <DataTable
        caption="Items served in this range"
        columns={[
          { key: 'item', header: 'Item', render: (r) => r.name },
          { key: 'qty', header: 'Quantity sold', align: 'right', render: (r) => formatCount(r.quantity) },
          { key: 'revenue', header: 'Revenue', align: 'right', render: (r) => formatBirr(r.revenueCents) },
        ]}
        rows={report.itemsServed}
        rowKey={(r) => r.name}
        empty={{ message: 'No items were sold in this range.' }}
      />

      <SectionTitle id="completed" note={completed.matchCount ? `Showing ${formatShowing(completed.first, completed.last, completed.matchCount)}` : undefined}>
        Completed orders
      </SectionTitle>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <FilterGroup
          label="Payment method"
          current={completed.method}
          options={[{ value: '', label: 'All' }, ...report.methods.map((m) => ({ value: m, label: m }))]}
          hrefFor={(value) => hrefFor({ method: value || null })}
        />
        {completed.method && (
          <p className="text-[13px] text-muted" aria-live="polite">
            <strong className="text-fg">{formatCount(completed.matchCount)}</strong> {completed.matchCount === 1 ? 'order' : 'orders'} paid with {completed.method} &middot;{' '}
            <strong className="text-fg">{formatBirr(completed.matchCents)}</strong> via {completed.method}
          </p>
        )}
      </div>
      <DataTable
        caption="Completed orders in this range"
        columns={columns}
        rows={completed.rows}
        rowKey={(r) => r.id}
        rowAttrs={rowAttrs('completed')}
        rowClassName={rowClassName('completed')}
        empty={{ message: completed.method ? `No orders were paid with ${completed.method} in this range.` : 'No completed orders in this range.', clearHref: completed.method ? hrefFor({}) : undefined }}
      />
      {completed.pageCount > 1 && (
        <nav aria-label="Completed orders pages" className="no-print mt-3 flex items-center justify-between text-[13px] text-muted">
          <span>{formatShowing(completed.first, completed.last, completed.matchCount)}</span>
          <span className="flex gap-2">
            {completed.page > 1 && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${hrefFor({ method: completed.method || null, page: completed.page - 1 })}#completed`}>Previous</Link>
              </Button>
            )}
            {completed.page < completed.pageCount && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${hrefFor({ method: completed.method || null, page: completed.page + 1 })}#completed`}>Next</Link>
              </Button>
            )}
          </span>
        </nav>
      )}

      <SectionTitle note={report.cancelled.count > report.cancelled.rows.length ? `Showing the latest ${report.cancelled.rows.length} of ${formatCount(report.cancelled.count)}` : undefined}>
        Rejected / cancelled orders
      </SectionTitle>
      <DataTable
        caption="Rejected and cancelled orders in this range"
        columns={[
          { key: 'placed', header: 'Placed', render: (r) => <span className="tabular-nums">{formatDateTime(r.placedAt)}</span> },
          { key: 'table', header: 'Table', render: (r) => <span className="font-semibold">{r.table}</span> },
          { key: 'items', header: 'Items', className: 'whitespace-normal', render: (r) => (r.items.length ? r.items.join(', ') : <NoValue />) },
          { key: 'value', header: 'Value', align: 'right', render: (r) => formatBirr(r.valueCents) },
        ]}
        rows={report.cancelled.rows}
        rowKey={(r) => r.id}
        rowAttrs={rowAttrs('cancelled')}
        rowClassName={rowClassName('cancelled')}
        empty={{ message: 'No rejected orders in this range.' }}
      />

      <SectionTitle note={report.removed.count > report.removed.rows.length ? `Showing the latest ${report.removed.rows.length} of ${formatCount(report.removed.count)}` : undefined}>
        Removed items (X button or quantity reduced)
      </SectionTitle>
      <DataTable
        caption="Removed items in this range"
        columns={[
          { key: 'when', header: 'When', render: (r) => <span className="tabular-nums">{formatDateTime(r.at)}</span> },
          { key: 'table', header: 'Table', render: (r) => r.table ?? <NoValue /> },
          { key: 'item', header: 'Item', render: (r) => r.item ?? <NoValue /> },
          { key: 'qty', header: 'Qty', align: 'right', render: (r) => (r.quantity === null ? <NoValue /> : formatCount(r.quantity)) },
          { key: 'value', header: 'Value', align: 'right', render: (r) => formatBirr(r.valueCents) },
          { key: 'reason', header: 'Reason', optional: true, render: (r) => r.reason ?? <NoValue /> },
          { key: 'staff', header: 'Staff', render: (r) => r.staff ?? <NoValue /> },
        ]}
        rows={report.removed.rows}
        rowKey={(r) => r.id}
        empty={{ message: 'No removed items in this range.' }}
      />
    </>
  );
}

/** A staff name with a dot in the colour the admin gave that person. The colour is data from the staff table, not a design token. */
function StaffTag({ name, color }: { name: string | null; color: string | null }) {
  if (!name) return <NoValue />;
  return (
    <span className="inline-flex items-center gap-1.5">
      {color && /^#[0-9a-f]{6}$/i.test(color) && <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: color }} />}
      {name}
    </span>
  );
}
