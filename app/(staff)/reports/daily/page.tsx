import { NotAllowed } from '@/components/shell/NotAllowed';
import { idParam, param, queryString } from '@/lib/query';
import { getPageStaff } from '@/server/auth/page';
import { pageAppContext } from '@/server/page-context';
import { DAILY_ROLES, dailyReport } from '@/server/domain/reports/daily';
import { resolveRange } from '@/server/domain/reports/range';
import { DailyReportView } from './DailyReportView';

export const metadata = { title: 'Daily report' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function DailyReportPage({ searchParams }: { searchParams: SearchParams }) {
  const query = await searchParams;
  const access = await getPageStaff(DAILY_ROLES, `/reports/daily${queryString({ start: param(query.start), end: param(query.end), method: param(query.method), page: param(query.page), order: param(query.order) })}`);
  if (!access.ok) return <NotAllowed role={access.staff.role} />;

  const app = await pageAppContext();
  const { range, error } = resolveRange({ start: param(query.start), end: param(query.end) }, app.now());
  const report = await dailyReport(app, access.staff, range, { method: param(query.method), page: Number(param(query.page)) || 1, orderId: idParam(query.order) });
  return <DailyReportView report={report} error={error} />;
}

