import { headers } from 'next/headers';
import { NotAllowed } from '@/components/shell/NotAllowed';
import { publicOrigin } from '@/server/auth/origin';
import { getPageStaff } from '@/server/auth/page';
import { pageAppContext } from '@/server/page-context';
import { qrTables } from '@/server/domain/qr-tables';
import { getScanKey } from '@/server/domain/table-session';
import { QrSheetView } from './QrSheetView';

export const metadata = { title: 'QR codes' };

export default async function QrPage() {
  const access = await getPageStaff(['admin'], '/admin/qr');
  if (!access.ok) return <NotAllowed role={access.staff.role} />;
  const app = await pageAppContext();
  return <QrSheetView origin={publicOrigin(app, await headers())} scanKey={await getScanKey(app.db)} tables={await qrTables(app.db)} />;
}
