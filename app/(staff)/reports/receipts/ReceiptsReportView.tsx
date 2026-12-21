import { NoValue } from '@/components/origin/NoValue';
import Link from 'next/link';
import { Search } from 'lucide-react';
import { DataTable } from '@/components/origin/DataTable';
import { FilterGroup } from '@/components/origin/FilterGroup';
import { MetricCard, MetricGrid } from '@/components/origin/MetricCard';
import { PageHeader } from '@/components/origin/PageHeader';
import { RangeFilter } from '@/components/origin/RangeFilter';
import { SectionTitle } from '@/components/origin/SectionTitle';
import { StatusBadge } from '@/components/origin/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { errorMessage } from '@/lib/error-messages';
import { formatBirr, formatCount, formatDateTime, formatDay, formatRange, formatShowing } from '@/lib/format';
import { queryString } from '@/lib/query';
import type { ReceiptsReport } from '@/server/domain/reports/receipts';
import { ReceiptThumb } from './ReceiptThumb';

export function ReceiptsReportView({ report, error }: { report: ReceiptsReport; error: 'bad_dates' | 'range_too_long' | null }) {
  const { range, cards, list, missing } = report;
  const base = '/reports/receipts';
  const hrefFor = (extra: Record<string, string | number | null>) => `${base}${queryString({ start: range.start, end: range.end, ...extra })}`;
  const filtered = Boolean(list.bank || list.q);
  const sinceDay = report.photosSince ? new Date(Date.parse(report.photosSince) + 3 * 3600_000).toISOString().slice(0, 10) : null;

  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'Reports' }, { label: 'Receipts' }]}
        title="Receipts"
        scope={`${formatRange(range.start, range.end)}, Addis time \u00b7 receipt photos of completed orders`}
      />
      <RangeFilter action={base} start={range.start} end={range.end} hidden={{ ...(list.bank ? { bank: list.bank } : {}), ...(list.q ? { q: list.q } : {}) }} error={error ? errorMessage(error) : null} />

      <MetricGrid>
        <MetricCard label="Receipts" value={formatCount(cards.receipts)} context="Photos on completed orders" />
        <MetricCard
          label="Total by bank"
          value={formatBirr(cards.totalByBankCents)}
          context={cards.byBank.length ? cards.byBank.map((b) => `${b.method} ${formatBirr(b.cents)}`).join(' \u00b7 ') : 'No bank payments'}
        />
        <MetricCard label="No photo" value={formatCount(cards.noPhoto)} tone={cards.noPhoto ? 'err' : undefined} context={cards.noPhoto ? 'Bank payments without a receipt photo' : 'Every bank payment has a photo'} />
      </MetricGrid>

      <SectionTitle id="receipts" note={list.total ? `Showing ${formatShowing(list.first, list.last, list.total)}` : undefined}>
        Receipts
      </SectionTitle>
      <div className="no-print mb-3 flex flex-wrap items-end justify-between gap-3">
        <FilterGroup
          label="Bank"
          current={list.bank}
          options={[{ value: '', label: 'All' }, ...report.banks.map((b) => ({ value: b, label: b }))]}
          hrefFor={(value) => hrefFor({ bank: value || null, q: list.q || null })}
        />
        <form method="get" action={base} role="search" className="flex items-end gap-2">
          <input type="hidden" name="start" value={range.start} />
          <input type="hidden" name="end" value={range.end} />
          {list.bank && <input type="hidden" name="bank" value={list.bank} />}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="receipt-search">Search</Label>
            <Input id="receipt-search" type="search" name="q" defaultValue={list.q} placeholder="Table, waitress or cashier" maxLength={100} className="w-[240px]" />
          </div>
          <Button type="submit" variant="outline">
            <Search aria-hidden />
            Search
          </Button>
        </form>
      </div>
      <DataTable
        caption="Receipt photos of completed orders"
        columns={[
          { key: 'photo', header: 'Photo', render: (r) => <ReceiptThumb id={r.id} label={`table ${r.table}, ${r.bank}, ${formatBirr(r.amountCents)}`} /> },
          { key: 'completed', header: 'Completed', render: (r) => <span className="tabular-nums">{formatDateTime(r.completedAt)}</span> },
          { key: 'table', header: 'Table', render: (r) => <span className="font-semibold">{r.table}</span> },
          { key: 'bank', header: 'Bank', render: (r) => r.bank },
          { key: 'amount', header: 'Amount', align: 'right', render: (r) => formatBirr(r.amountCents) },
          { key: 'waitress', header: 'Waitress', optional: true, render: (r) => r.waitress ?? <NoValue /> },
          { key: 'completedBy', header: 'Completed by', render: (r) => r.completedBy ?? <NoValue /> },
          { key: 'takenBy', header: 'Photo taken by', optional: true, render: (r) => r.takenBy },
        ]}
        rows={list.rows}
        rowKey={(r) => r.id}
        empty={{ message: filtered ? 'No receipt photos match your filter.' : 'No receipt photos in this range.', clearHref: filtered ? hrefFor({}) : undefined }}
      />
      {list.pageCount > 1 && (
        <nav aria-label="Receipts pages" className="no-print mt-3 flex items-center justify-between text-[13px] text-muted">
          <span>{formatShowing(list.first, list.last, list.total)}</span>
          <span className="flex gap-2">
            {list.page > 1 && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${hrefFor({ bank: list.bank || null, q: list.q || null, page: list.page - 1 })}#receipts`}>Previous</Link>
              </Button>
            )}
            {list.page < list.pageCount && (
              <Button asChild variant="outline" size="sm">
                <Link href={`${hrefFor({ bank: list.bank || null, q: list.q || null, page: list.page + 1 })}#receipts`}>Next</Link>
              </Button>
            )}
          </span>
        </nav>
      )}

      <SectionTitle note={sinceDay && sinceDay > range.start ? `Photos were first taken on ${formatDay(sinceDay)}, so earlier payments are not listed.` : undefined}>Bank payments without a receipt photo</SectionTitle>
      <DataTable
        caption="Bank payments that have no receipt photo"
        columns={[
          { key: 'time', header: 'Time', render: (r) => <span className="tabular-nums">{formatDateTime(r.completedAt)}</span> },
          { key: 'table', header: 'Table', render: (r) => <span className="font-semibold">{r.table}</span> },
          { key: 'paid', header: 'Paid with', render: (r) => <span className="inline-flex items-center gap-2">{r.method} <StatusBadge status="err">Missing photo</StatusBadge></span> },
          { key: 'amount', header: 'Amount', align: 'right', render: (r) => formatBirr(r.amountCents) },
          { key: 'by', header: 'Completed by', render: (r) => r.completedBy ?? <NoValue /> },
        ]}
        rows={missing}
        rowKey={(r) => `${r.orderId}-${r.method}`}
        empty={{ message: 'None. Every bank payment in this range has a receipt photo.' }}
      />
    </>
  );
}
