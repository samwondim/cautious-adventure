import { NotAllowed } from '@/components/shell/NotAllowed';
import { param, queryString } from '@/lib/query';
import { getPageStaff } from '@/server/auth/page';
import { pageAppContext } from '@/server/page-context';
import { KITCHEN_ROLES, kitchenReport } from '@/server/domain/reports/kitchen';
import { resolveRange } from '@/server/domain/reports/range';
import { KitchenReportView } from './KitchenReportView';

export const metadata = { title: 'Kitchen report' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function KitchenReportPage({ searchParams }: { searchParams: SearchParams }) {
  const query = await searchParams;
  const show = param(query.show) === 'diff' ? 'diff' : '';
  const access = await getPageStaff(KITCHEN_ROLES, `/reports/kitchen${queryString({ start: param(query.start), end: param(query.end), show, page: param(query.page) })}`);
  if (!access.ok) return <NotAllowed role={access.staff.role} />;

  const app = await pageAppContext();
  const { range, error } = resolveRange({ start: param(query.start), end: param(query.end) }, app.now());
  const report = await kitchenReport(app, access.staff, range, { onlyDifferences: show === 'diff', page: Number(param(query.page)) || 1 });
  return <KitchenReportView report={report} error={error} />;
}
