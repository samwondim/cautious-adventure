'use client';

import { Download, Loader2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { notify } from '@/components/origin/notify';
import { Button } from '@/components/ui/button';
import { errorMessage } from '@/lib/error-messages';
import { formatBytes } from '@/lib/format';

/**
 * Take a snapshot now and download it. A busy button until the server has saved the backup and sent it, then a toast
 * (PORT_PLAN.md 18.3.5). The file is stored first and streamed from disk, so what is downloaded is what is kept.
 */
export function DownloadBackupButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    try {
      const response = await fetch('/api/legacy/backup_download?action=now', { credentials: 'same-origin', cache: 'no-store' });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        notify.error(errorMessage(body?.error));
        return;
      }
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'origin-backup.json';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      notify.success(`Backup saved and downloaded (${formatBytes(blob.size)}).`);
      router.refresh();
    } catch {
      notify.error('The server did not answer, so no backup was downloaded. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button type="button" onClick={download} disabled={busy} aria-busy={busy}>
      {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Download aria-hidden />}
      Download backup
    </Button>
  );
}
