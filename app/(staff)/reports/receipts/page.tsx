import { NotAllowed } from '@/components/shell/NotAllowed';
import { param, queryString } from '@/lib/query';
import { getPageStaff } from '@/server/auth/page';
import { pageAppContext } from '@/server/page-context';
import { RECEIPT_ROLES, receiptsReport } from '@/server/domain/reports/receipts';
import { resolveRange } from '@/server/domain/reports/range';
import { ReceiptsReportView } from './ReceiptsReportView';

export const metadata = { title: 'Receipts' };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function ReceiptsReportPage({ searchParams }: { searchParams: SearchParams }) {
  const query = await searchParams;
  const access = await getPageStaff(RECEIPT_ROLES, `/reports/receipts${queryString({ start: param(query.start), end: param(query.end), bank: param(query.bank), q: param(query.q), page: param(query.page) })}`);
  if (!access.ok) return <NotAllowed role={access.staff.role} />;

  const app = await pageAppContext();
  const { range, error } = resolveRange({ start: param(query.start), end: param(query.end) }, app.now());
  const report = await receiptsReport(app, access.staff, range, { bank: param(query.bank), q: param(query.q), page: Number(param(query.page)) || 1 });
  return <ReceiptsReportView report={report} error={error} />;
}
