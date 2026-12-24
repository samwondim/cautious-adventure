import { NotAllowed } from '@/components/shell/NotAllowed';
import { idParam, param, queryString } from '@/lib/query';
import { getPageStaff } from '@/server/auth/page';
import { pageAppContext } from '@/server/page-context';
import { STAFF_PALETTE } from '@/server/domain/staff-admin';
import { LOGIN_LOG_LIMIT, listLoginLog, listStaff, staffCards, STAFF_VIEW_ROLES } from '@/server/domain/staff-view';
import { StaffAccessView } from './StaffAccessView';

export const metadata = { title: 'Staff and access' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function StaffAccessPage({ searchParams }: { searchParams: SearchParams }) {
  const query = await searchParams;
  const rawView = param(query.view);
  const view = rawView === 'login' || rawView === 'failed' ? rawView : 'all';
  const focusId = idParam(query.staff);
  const access = await getPageStaff(STAFF_VIEW_ROLES, `/admin/staff${queryString({ view: view === 'all' ? null : view, staff: focusId })}`);
  if (!access.ok) return <NotAllowed role={access.staff.role} />;

  const app = await pageAppContext();
  return (
    <StaffAccessView
      currentId={access.staff.id}
      focusId={focusId}
      cards={await staffCards(app, access.staff)}
      staff={await listStaff(app, access.staff)}
      log={await listLoginLog(app, access.staff, view)}
      limit={LOGIN_LOG_LIMIT}
      palette={STAFF_PALETTE}
    />
  );
}
