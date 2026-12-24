import { FilterGroup } from '@/components/origin/FilterGroup';
import { MetricCard, MetricGrid } from '@/components/origin/MetricCard';
import { PageHeader } from '@/components/origin/PageHeader';
import { SectionTitle } from '@/components/origin/SectionTitle';
import { ScrollIntoView } from '@/components/shell/ScrollIntoView';
import { formatCount } from '@/lib/format';
import type { LoginRow, StaffCards, StaffRow } from '@/server/domain/staff-view';
import { LoginMonitor } from './LoginMonitor';
import { AddStaffButton, StaffManager } from './StaffManager';

export function StaffAccessView({
  currentId,
  focusId,
  cards,
  staff,
  log,
  limit,
  palette,
}: {
  currentId: number;
  /** The account the page was opened for (from the global search). */
  focusId: number | null;
  cards: StaffCards;
  staff: StaffRow[];
  log: { view: 'all' | 'login' | 'failed'; total: number; rows: LoginRow[] };
  limit: number;
  palette: string[];
}) {
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'People' }, { label: 'Staff and access' }]}
        title="Staff and access"
        scope="Everyone signs in on the same screen with a name and PIN; the name decides the role."
        actions={<AddStaffButton />}
      />
      <MetricGrid>
        <MetricCard label="Logins (24 h)" value={formatCount(cards.logins24h)} context="Successful sign-ins" />
        <MetricCard label="Failed attempts (24 h)" value={formatCount(cards.failed24h)} tone={cards.failed24h ? 'warn' : undefined} context="Wrong or locked out" />
        <MetricCard label="Staff accounts" value={formatCount(cards.accounts)} context={`${formatCount(cards.activeAccounts)} active`} />
      </MetricGrid>

      <SectionTitle>Staff</SectionTitle>
      {focusId !== null && <ScrollIntoView selector={`[data-staff-id="${focusId}"]`} />}
      <StaffManager staff={staff} currentId={currentId} focusId={focusId} palette={palette} />

      <SectionTitle>Login monitor</SectionTitle>
      <div className="mb-3">
        <FilterGroup
          label="View"
          current={log.view === 'all' ? '' : log.view}
          options={[
            { value: '', label: 'Everything' },
            { value: 'login', label: 'Logins & logouts' },
            { value: 'failed', label: 'Failed attempts' },
          ]}
          hrefFor={(value) => (value ? `/admin/staff?view=${value}` : '/admin/staff')}
        />
      </div>
      <LoginMonitor key={log.view} rows={log.rows} view={log.view} total={log.total} limit={limit} />
    </>
  );
}
