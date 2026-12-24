import { NotAllowed } from '@/components/shell/NotAllowed';
import { getPageStaff } from '@/server/auth/page';
import { pageAppContext } from '@/server/page-context';
import { listBackups } from '@/server/domain/backup';
import { storageUsage } from '@/server/domain/backup-files';
import { BackupsView } from './BackupsView';

export const metadata = { title: 'Backups' };

export default async function BackupsPage() {
  const access = await getPageStaff(['admin'], '/admin/backups');
  if (!access.ok) return <NotAllowed role={access.staff.role} />;
  const app = await pageAppContext();
  return <BackupsView backups={await listBackups(app)} usage={storageUsage(app)} />;
}
