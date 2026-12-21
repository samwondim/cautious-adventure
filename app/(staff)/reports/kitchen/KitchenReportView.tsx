import { NoValue } from '@/components/origin/NoValue';
import Link from 'next/link';
import { DataTable } from '@/components/origin/DataTable';
import { FilterGroup } from '@/components/origin/FilterGroup';
import { MetricCard, MetricGrid } from '@/components/origin/MetricCard';
import { PageHeader } from '@/components/origin/PageHeader';
import { RangeFilter } from '@/components/origin/RangeFilter';
import { SectionTitle } from '@/components/origin/SectionTitle';
import { StatusBadge } from '@/components/origin/StatusBadge';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/error-messages';
import { formatCount, formatDateTime, formatDuration, formatRange, formatShowing, formatTime } from '@/lib/format';
import { queryString } from '@/lib/query';
import type { KitchenReport, LineFlag } from '@/server/domain/reports/kitchen';
import { RemoveLineButton } from './RemoveLineButton';

const FLAG_LABEL: Record<LineFlag, string> = { deleted_order: 'Deleted order', deleted_item: 'Deleted item', cancelled_order: 'Cancelled order' };

export function KitchenReportView({ report, error }: { report: KitchenReport; error: 'bad_dates' | 'range_too_long' | null }) {
  const { range, cards, flagged, sent } = report;
  const base = '/reports/kitchen';
  const hrefFor = (extra: Record<string, string | number | null>) => `${base}${queryString({ start: range.start, end: range.end, ...extra })}`;
  const onlyDifferences = report.compare.onlyDifferences;
  const flaggedTotal = flagged.deletedOrder + flagged.deletedItem + flagged.cancelledOrder;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Reports' }, { label: 'Kitchen' }]}
        title="Kitchen report"
        scope={`${formatRange(range.start, range.end)}, Addis time \u00b7 dishes the kitchen marked ready`}
      />
      <RangeFilter action={base} start={range.start} end={range.end} error={error ? errorMessage(error) : null} />

      <MetricGrid>
        <MetricCard label="Items cooked" value={formatCount(cards.itemsCooked)} />
        <MetricCard label="Different dishes" value={formatCount(cards.dishes)} />
        <MetricCard label="Orders served" value={formatCount(cards.ordersServed)} />
        <MetricCard label="Avg cook time" value={formatDuration(cards.avgSeconds)} />
        <MetricCard label="Sold (daily report)" value={formatCount(cards.sold)} context="Kitchen dishes on completed orders" />
        <MetricCard
          label="Difference"
          value={`${cards.difference > 0 ? '+' : ''}${formatCount(cards.difference)}`}
          tone={cards.difference === 0 ? undefined : 'warn'}
          context={cards.difference === 0 ? 'Cooked and sold match' : cards.difference > 0 ? 'Cooked more than sold' : 'Sold more than cooked'}
        />
      </MetricGrid>

      {flaggedTotal > 0 && (
        <p className="mb-2 rounded-control border border-warn-line bg-warn-bg px-3 py-2 text-[13px] text-warn-ink" data-testid="flagged-note">
          Some kitchen lines in this range no longer match an order: {formatCount(flagged.deletedOrder)} from deleted orders, {formatCount(flagged.deletedItem)} from deleted items
          {flagged.cancelledOrder ? `, ${formatCount(flagged.cancelledOrder)} from cancelled orders` : ''}. They are counted and flagged below, not hidden.
        </p>
      )}

      <SectionTitle>Items cooked</SectionTitle>
      <DataTable
        caption="Items cooked in this range"
        columns={[
          { key: 'dish', header: 'Dish', render: (r) => r.name },
          { key: 'qty', header: 'Quantity cooked', align: 'right', render: (r) => formatCount(r.quantity) },
          { key: 'avg', header: 'Avg time', align: 'right', render: (r) => formatDuration(r.avgSeconds) },
          { key: 'slowest', header: 'Slowest', align: 'right', render: (r) => formatDuration(r.slowestSeconds) },
        ]}
        rows={report.cooked}
        rowKey={(r) => r.menuItemId}
        empty={{ message: 'Nothing was marked ready in this range.' }}
      />

      <SectionTitle note={`${formatCount(report.compare.differences)} ${report.compare.differences === 1 ? 'dish differs' : 'dishes differ'}`}>Kitchen vs sales check</SectionTitle>
      <div className="mb-3">
        <FilterGroup
          label="Show"
          current={onlyDifferences ? 'diff' : ''}
          options={[
            { value: '', label: 'All dishes' },
            { value: 'diff', label: 'Only differences' },
          ]}
          hrefFor={(value) => hrefFor({ show: value || null })}
        />
      </div>
      <DataTable
        caption="Dishes cooked compared with dishes sold"
        columns={[
          { key: 'dish', header: 'Dish', render: (r) => r.name },
          { key: 'cooked', header: 'Cooked', align: 'right', render: (r) => formatCount(r.cooked) },
          { key: 'sold', header: 'Sold', align: 'right', render: (r) => formatCount(r.sold) },
          { key: 'diff', header: 'Difference', align: 'right', render: (r) => `${r.difference > 0 ? '+' : ''}${formatCount(r.difference)}` },
          { key: 'status', header: 'Status', render: (r) => (r.difference === 0 ? <StatusBadge status="ok">Matches</StatusBadge> : <StatusBadge status="warn">Difference</StatusBadge>) },
        ]}
        rows={report.compare.rows}
        rowKey={(r) => r.menuItemId}
        empty={
          onlyDifferences
            ? { message: 'Every dish matches in this range.', clearHref: hrefFor({}), clearLabel: 'Show all dishes' }
            : { message: 'No kitchen dishes were cooked or sold in this range.' }
        }
      />

      <SectionTitle id="sent" note={sent.total ? `Showing ${formatShowing(sent.first, sent.last, sent.total)} orders` : undefined}>
        Every dish sent out
      </SectionTitle>
      <DataTable
        caption="Dishes sent out of the kitchen, one row per order"
        columns={[
          { key: 'time', header: 'Time', render: (r) => <span className="tabular-nums">{range.days === 1 ? formatTime(r.lastReadyAt) : formatDateTime(r.lastReadyAt)}</span> },
          { key: 'table', header: 'Table', render: (r) => <span className="font-semibold">{r.table}</span> },
          {
            key: 'items',
            header: 'Items',
            className: 'min-w-[260px] whitespace-normal',
            render: (r) => (
              <ul className="flex flex-col gap-1">
                {r.lines.map((l) => (
                  <li key={l.id} className="flex flex-wrap items-center gap-1.5">
                    <span>
                      {l.quantity}x {l.name}
                    </span>
                    {l.prepSeconds !== null && <span className="text-[12px] text-muted tabular-nums">{formatDuration(l.prepSeconds)}</span>}
                    {l.flags.map((f) => (
                      <StatusBadge key={f} status="warn">
                        {FLAG_LABEL[f]}
                      </StatusBadge>
                    ))}
                    <RemoveLineButton id={l.id} label={`${l.quantity}x ${l.name}`} detail={`for table ${r.table}, marked ready by ${l.readyBy} at ${formatDateTime(l.readyAt, true)}.`} />
                  </li>
                ))}
              </ul>
            ),
          },
          { key: 'cook', header: 'Cook time', align: 'right', optional: true, render: (r) => formatDuration(r.avgSeconds) },
          { key: 'slowest', header: 'Slowest', align: 'right', optional: true, render: (r) => (r.slowestSeconds === null ? <NoValue /> : `${formatDuration(r.slowestSeconds)}${r.slowestName && r.lines.length > 1 ? ` (${r.slowestName})` : ''}`) },
          { key: 'by', header: 'Marked by', render: (r) => r.markedBy.join(', ') },
          { key: 'qty', header: 'Qty', align: 'right', render: (r) => formatCount(r.quantity) },
        ]}
        rows={sent.orders}
        rowKey={(r) => r.orderId}
        empty={{ message: 'No dishes were sent out in this range.' }}
      />
      {sent.pageCount > 1 && (
        <nav aria-label="Sent dishes pages" className="no-print mt-3 flex items-center justify-between text-[13px] text-muted">
          <span>{formatShowing(sent.first, sent.last, sent.total)}</span>
          <span className="flex gap-2">
            {sent.page > 1 && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${hrefFor({ show: onlyDifferences ? 'diff' : null, page: sent.page - 1 })}#sent`}>Previous</Link>
              </Button>
            )}
            {sent.page < sent.pageCount && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${hrefFor({ show: onlyDifferences ? 'diff' : null, page: sent.page + 1 })}#sent`}>Next</Link>
              </Button>
            )}
          </span>
        </nav>
      )}
    </>
  );
}
