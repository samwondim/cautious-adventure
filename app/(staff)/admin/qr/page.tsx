import { headers } from 'next/headers';
import { NotAllowed } from '@/components/shell/NotAllowed';
import { publicOrigin } from '@/server/auth/origin';
import { getPageStaff } from '@/server/auth/page';
import { getAppContext } from '@/server/context';
import { qrTables } from '@/server/domain/qr-tables';
import { getScanKey } from '@/server/domain/table-session';
import { QrSheetView } from './QrSheetView';

export const metadata = { title: 'QR codes' };

export default async function QrPage() {
  const access = await getPageStaff(['admin'], '/admin/qr');
  if (!access.ok) return <NotAllowed role={access.staff.role} />;
  const app = getAppContext();
  return <QrSheetView origin={publicOrigin(app, await headers())} scanKey={getScanKey(app.db)} tables={qrTables(app.db)} />;
}
