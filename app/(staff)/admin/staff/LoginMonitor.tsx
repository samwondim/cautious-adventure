'use client';

import { NoValue } from '@/components/origin/NoValue';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { ConfirmDialog } from '@/components/origin/ConfirmDialog';
import { DataTable } from '@/components/origin/DataTable';
import { notify } from '@/components/origin/notify';
import { StatusBadge } from '@/components/origin/StatusBadge';
import { Button } from '@/components/ui/button';
import { describeDevice, describeLoginNote } from '@/lib/device';
import { formatDateTime } from '@/lib/format';
import type { LoginRow } from '@/server/domain/staff-view';
import { deleteLoginRows, deleteLoginView } from './actions';

const VIEW_LABEL = { all: 'everything', login: 'logins and logouts', failed: 'failed attempts' } as const;

/**
 * The login monitor table. Deleting one row changes the screen at once and shows a 6 second Undo; the delete is only
 * sent when that toast closes without Undo (PORT_PLAN.md 18.3.5). Deleting a whole view waits for the server.
 */
export function LoginMonitor({ rows, view, total, limit }: { rows: LoginRow[]; view: 'all' | 'login' | 'failed'; total: number; limit: number }) {
  const [hidden, setHidden] = useState<ReadonlySet<number>>(new Set());
  const show = (id: number) => setHidden((h) => new Set([...h].filter((x) => x !== id)));
  const hide = (id: number) => setHidden((h) => new Set([...h, id]));
  const visible = rows.filter((r) => !hidden.has(r.id));

  function removeRow(row: LoginRow) {
    hide(row.id);
    notify.undo(`Deleted the ${row.event} record of ${row.username ?? 'unknown'}.`, {
      onUndo: () => show(row.id),
      onClose: async () => {
        const result = await deleteLoginRows({ ids: [row.id] }).catch(() => null);
        if (!result || !result.ok) {
          show(row.id);
          notify.error(`Couldn't delete that record. ${result ? result.message : 'The server did not answer.'}`);
        }
      },
    });
  }

  return (
    <>
      <div className="mb-3 flex justify-end">
        <ConfirmDialog
          trigger={
            <Button type="button" variant="outline" size="sm" disabled={total === 0}>
              <Trash2 aria-hidden />
              Delete view
            </Button>
          }
          title="Delete this view?"
          description={
            <p>
              This permanently deletes all {total} {total === 1 ? 'entry' : 'entries'} of {VIEW_LABEL[view]}, including those not shown here. It cannot be undone.
            </p>
          }
          confirmLabel="Delete view"
          destructive
          successMessage="The view was deleted."
          onConfirm={() => deleteLoginView({ view })}
        />
      </div>
      <DataTable
        caption="Login monitor"
        columns={[
          { key: 'when', header: 'When', render: (r) => <span className="tabular-nums">{formatDateTime(r.at, true)}</span> },
          {
            key: 'event',
            header: 'Event',
            render: (r) => (r.event === 'login' ? <StatusBadge status="ok">Login</StatusBadge> : r.event === 'failed' ? <StatusBadge status="err">Failed</StatusBadge> : <StatusBadge status="neutral">Logout</StatusBadge>),
          },
          { key: 'who', header: 'Who', render: (r) => r.username ?? <NoValue /> },
          { key: 'device', header: 'Device', optional: true, render: (r) => <span title={r.device ?? undefined}>{describeDevice(r.device)}</span> },
          { key: 'ip', header: 'IP address', optional: true, render: (r) => <span className="tabular-nums">{r.ip ?? <NoValue />}</span> },
          { key: 'note', header: 'Note', optional: true, render: (r) => describeLoginNote(r.note) || <NoValue /> },
          {
            key: 'delete',
            header: 'Delete',
            srOnlyHeader: true,
            align: 'right',
            render: (r) => (
              <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete the ${r.event} record of ${r.username ?? 'unknown'} at ${formatDateTime(r.at, true)}`} onClick={() => removeRow(r)}>
                <Trash2 aria-hidden />
              </Button>
            ),
          },
        ]}
        rows={visible}
        rowKey={(r) => r.id}
        empty={{ message: view === 'all' ? 'Nothing logged yet.' : `No ${VIEW_LABEL[view]} logged.`, clearHref: view === 'all' ? undefined : '/admin/staff', clearLabel: 'Show everything' }}
      />
      <p className="mt-2 text-[13px] text-muted">
        Showing the latest {Math.min(limit, total)} of {total} {total === 1 ? 'entry' : 'entries'}. Wrong PINs are never stored, only the time, device and IP of the attempt.
      </p>
    </>
  );
}
