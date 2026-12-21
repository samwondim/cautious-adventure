import { DataTable } from '@/components/origin/DataTable';
import { MetricCard, MetricGrid } from '@/components/origin/MetricCard';
import { PageHeader } from '@/components/origin/PageHeader';
import { SectionTitle } from '@/components/origin/SectionTitle';
import { StatusBadge } from '@/components/origin/StatusBadge';
import { Button } from '@/components/ui/button';
import { formatBytes, formatCount, formatDateTime } from '@/lib/format';
import type { BackupListEntry } from '@/server/domain/backup';
import type { StorageUsage } from '@/server/domain/backup-files';
import { DownloadBackupButton } from './DownloadBackupButton';

export function BackupsView({ backups, usage }: { backups: BackupListEntry[]; usage: StorageUsage }) {
  const snapshots = backups.filter((b) => b.kind === 'snapshot');
  const last = snapshots[0];
  return (
    <>
      <PageHeader
        breadcrumbs={[{ label: 'System' }, { label: 'Backups' }]}
        title="Backups"
        scope="A copy of everything in the database, kept apart from the reports so it still works if something else breaks."
        actions={<DownloadBackupButton />}
      />
      <MetricGrid>
        <MetricCard label="Last snapshot" value={last ? formatDateTime(last.createdAt) : 'None yet'} context={last ? `${formatBytes(last.sizeBytes)}` : 'Download one with the button above'} />
        <MetricCard label="Snapshots" value={formatCount(snapshots.length)} context="Full copies of every table" />
        <MetricCard label="Auto-log files" value={formatCount(backups.length - snapshots.length)} context="One line per completed or cancelled order" />
        <MetricCard
          label="Disk use of storage"
          value={formatBytes(usage.totalBytes)}
          context={`Receipts ${formatBytes(usage.receiptsBytes)} (${formatCount(usage.receiptFiles)} photos, kept forever) \u00b7 menu ${formatBytes(usage.menuBytes)} \u00b7 backups ${formatBytes(usage.backupsBytes)}${usage.freeBytes === null ? '' : ` \u00b7 ${formatBytes(usage.freeBytes)} free on this disk`}`}
        />
      </MetricGrid>

      <p className="mb-2 max-w-3xl text-[13px] text-muted">
        <strong className="text-fg">Auto-log files</strong> get one line the moment an order is completed or cancelled, so they never depend on anyone clicking a button.{' '}
        <strong className="text-fg">Snapshots</strong> are a full copy of every table, taken on demand with the button above, and automatically right before a master reset.
      </p>

      <SectionTitle>Backup files</SectionTitle>
      <DataTable
        caption="Stored backup files"
        columns={[
          { key: 'file', header: 'File', className: 'font-mono text-[12px]', render: (b) => b.file },
          { key: 'type', header: 'Type', render: (b) => <StatusBadge status="neutral">{b.kind === 'snapshot' ? 'Snapshot' : 'Auto-log'}</StatusBadge> },
          { key: 'saved', header: 'Saved', render: (b) => <span className="tabular-nums">{formatDateTime(b.createdAt, true)}</span> },
          { key: 'size', header: 'Size', align: 'right', render: (b) => formatBytes(b.sizeBytes) },
          {
            key: 'download',
            header: 'Download',
            srOnlyHeader: true,
            align: 'right',
            render: (b) =>
              b.exists ? (
                <Button asChild variant="outline" size="sm">
                  <a href={`/api/admin/backups/${b.id}`} download aria-label={`Download ${b.file}`}>
                    Download
                  </a>
                </Button>
              ) : (
                <StatusBadge status="warn">File missing</StatusBadge>
              ),
          },
        ]}
        rows={backups}
        rowKey={(b) => b.id}
        empty={{ message: 'No backups yet. One is created automatically the next time an order is completed or cancelled.' }}
      />
    </>
  );
}
