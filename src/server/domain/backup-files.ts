/** Opening one stored backup file for download, and the disk use of the storage folder (PORT_PLAN.md 18.1 step 6). */
import { eq } from 'drizzle-orm';
import { createReadStream, readdirSync, statSync, statfsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { backups } from '../../db/schema';
import type { AppContext } from '../context';
import { SAFE_BACKUP_NAME, backupsDir } from './backup';

export type BackupFile =
  | { ok: true; body: ReadableStream<Uint8Array>; fileName: string; contentType: string; size: number }
  | { ok: false; error: 'not_found' };

const CONTENT_TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.jsonl': 'application/x-ndjson; charset=utf-8',
};

/**
 * Open a stored backup. The file is found through its `backups` row, never through anything the request supplies: the
 * request carries only the row id. A stored name that is not a plain file name the app itself wrote, or whose type is
 * not one of the two we write for download, is never opened. (The full database copy beside a snapshot holds PIN hashes
 * and the two secret settings, so it is never served.)
 */
export async function openBackupFile(app: AppContext, id: number): Promise<BackupFile> {
  const row = (await app.db.select().from(backups).where(eq(backups.id, id)))[0];
  if (!row) return { ok: false, error: 'not_found' };
  const contentType = CONTENT_TYPES[path.extname(row.file).toLowerCase()];
  if (!SAFE_BACKUP_NAME.test(row.file) || !contentType) return { ok: false, error: 'not_found' };
  const full = path.join(backupsDir(app), row.file);
  const info = await stat(full).catch(() => null);
  if (!info?.isFile()) return { ok: false, error: 'not_found' };
  return { ok: true, body: Readable.toWeb(createReadStream(full)) as ReadableStream<Uint8Array>, fileName: row.file, contentType, size: info.size };
}

export interface StorageUsage {
  receiptsBytes: number;
  menuBytes: number;
  backupsBytes: number;
  totalBytes: number;
  receiptFiles: number;
  /** Free space on the disk that holds the storage folder, or null when the system will not say. */
  freeBytes: number | null;
}

function folderSize(dir: string): { bytes: number; files: number } {
  let bytes = 0;
  let files = 0;
  let entries: import('node:fs').Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return { bytes, files }; // a folder that does not exist yet is empty
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const inner = folderSize(full);
      bytes += inner.bytes;
      files += inner.files;
    } else if (entry.isFile()) {
      bytes += statSync(full).size;
      files += 1;
    }
  }
  return { bytes, files };
}

/** How much disk `storage/` uses: receipt photos (kept forever), menu photos and backups. */
export function storageUsage(app: AppContext): StorageUsage {
  const root = path.resolve(/* turbopackIgnore: true */ app.config.storageDir);
  const receipts = folderSize(path.join(root, 'receipts'));
  const menu = folderSize(path.join(root, 'menu'));
  const backupFiles = folderSize(path.join(root, 'backups'));
  let freeBytes: number | null = null;
  try {
    const fs = statfsSync(root);
    freeBytes = fs.bavail * fs.bsize;
  } catch {
    freeBytes = null;
  }
  return {
    receiptsBytes: receipts.bytes,
    menuBytes: menu.bytes,
    backupsBytes: backupFiles.bytes,
    totalBytes: receipts.bytes + menu.bytes + backupFiles.bytes,
    receiptFiles: receipts.files,
    freeBytes,
  };
}
