/**
 * Snapshots and the backups list (PORT_PLAN.md sections 6 and 17).
 *
 * Every snapshot is a pair of files in `<storageDir>/backups/`, which is never
 * served publicly:
 *   snapshot_<label>_YYYY-MM-DD_HHMMSS.json  the legacy format, no secrets; this is what `backup_download` serves
 *   snapshot_<label>_YYYY-MM-DD_HHMMSS.db    a `pg_dump` of the database (custom format, for `pg_restore`) with everything,
 *                                            including staff, PIN hashes, sessions, order events and the two secret settings
 * The JSON is read in the transaction whose snapshot `pg_dump` uses, so the two always describe the same instant. Only the JSON gets a row in
 * the `backups` table (kind `snapshot`); the copy sits beside it under the same name.
 */
import { desc, sql } from 'drizzle-orm';
import { chmodSync, existsSync, fsyncSync, mkdirSync, openSync, closeSync, renameSync, rmSync, statSync, writeSync } from 'node:fs';
import path from 'node:path';
import { readTransaction } from '../../db/client';
import { backups } from '../../db/schema';
import type { AppContext } from '../context';
import { ADDIS_OFFSET_MS } from './time';
import { buildLegacySnapshot, serializeSnapshot } from './backup-format';
import { DomainError } from './errors';
import { pgDump } from './pg-dump';
import { errorMessage } from '../errors';

/** Plain-language text for the codes the legacy cashier page has no message for; sent as `message` next to `error`. */
export const BACKUP_ERROR_MESSAGES: Record<string, string> = {
  snapshot_failed: 'The backup snapshot could not be saved, so nothing was changed. Check the free disk space and try again.',
  reset_not_configured: 'No master reset PIN is set on this system, so a reset is not possible. Set one with the set-master-pin command.',
};

export const backupError = (code: keyof typeof BACKUP_ERROR_MESSAGES): DomainError => new DomainError(code, { message: BACKUP_ERROR_MESSAGES[code] });

export const backupsDir = (app: AppContext): string => path.resolve(/* turbopackIgnore: true */ app.config.storageDir, 'backups');

/** Only plain names the app itself wrote are ever opened. */
export const SAFE_BACKUP_NAME = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9-]+)+$/;

export type SnapshotLabel = 'manual' | 'reset' | 'scheduled';

/** `2026-12-18_110032`: an instant as Addis local time, the legacy snapshot file name stamp. */
export function snapshotStamp(now: Date): string {
  const iso = new Date(now.getTime() + ADDIS_OFFSET_MS).toISOString();
  return `${iso.slice(0, 10)}_${iso.slice(11, 19).replaceAll(':', '')}`;
}

export function ensureBackupsDir(app: AppContext): string {
  const dir = backupsDir(app);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export interface SnapshotResult {
  id: number;
  label: SnapshotLabel;
  /** File names inside the backups folder. */
  jsonFile: string;
  dbFile: string;
  jsonPath: string;
  dbPath: string;
  sizeBytes: number;
  createdAt: string;
}

/** Write a text file the way the receipt photos are written: temporary name, flush, rename. Private to the server user. */
export function writeFileAtomic(file: string, text: string): void {
  const temp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  try {
    const fd = openSync(temp, 'w', 0o600);
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temp, file);
  } catch (err) {
    rmSync(temp, { force: true });
    throw err;
  }
}

// One snapshot at a time: the file names are chosen by looking at what is there.
let previous: Promise<unknown> = Promise.resolve();

/**
 * Take a snapshot now: the database copy, the legacy JSON, and the `backups` row. Throws `snapshot_failed`
 * (and leaves no half-written file behind) if any step fails, so `reset` can refuse to go on.
 */
export function createSnapshot(app: AppContext, label: SnapshotLabel): Promise<SnapshotResult> {
  const result = previous.then(() => writeSnapshot(app, label));
  previous = result.catch(() => undefined);
  return result;
}

async function writeSnapshot(app: AppContext, label: SnapshotLabel): Promise<SnapshotResult> {
  const createdAt = app.now();
  const dir = (() => {
    try {
      return ensureBackupsDir(app);
    } catch {
      throw backupError('snapshot_failed');
    }
  })();

  // Two snapshots in the same second get distinct names instead of overwriting each other.
  const stem = `snapshot_${label}_${snapshotStamp(createdAt)}`;
  let base = stem;
  for (let n = 2; existsSync(path.join(dir, `${base}.json`)) || existsSync(path.join(dir, `${base}.db`)); n++) base = `${stem}-${n}`;
  const jsonFile = `${base}.json`;
  const dbFile = `${base}.db`;
  const jsonPath = path.join(dir, jsonFile);
  const dbPath = path.join(dir, dbFile);
  const tempDb = path.join(dir, `.${dbFile}.${process.pid}.tmp`);

  const written: string[] = [];
  try {
    rmSync(tempDb, { force: true });
    closeSync(openSync(tempDb, 'wx', 0o600)); // private before pg_dump writes a byte into it

    const text = await readTransaction(app.db, async (tx) => {
      const [exported] = await tx.execute<{ id: string }>(sql`select pg_export_snapshot() as id`);
      await pgDump(app.db, tempDb, exported!.id);
      return serializeSnapshot(await buildLegacySnapshot(tx, { now: createdAt }));
    });
    chmodSync(tempDb, 0o600);

    renameSync(tempDb, dbPath);
    written.push(dbPath);
    writeFileAtomic(jsonPath, text);
    written.push(jsonPath);

    const sizeBytes = statSync(jsonPath).size;
    const [row] = await app.db
      .insert(backups)
      .values({ kind: 'snapshot', file: jsonFile, sizeBytes, createdAt: createdAt.toISOString() })
      .returning({ id: backups.id });
    return { id: row!.id, label, jsonFile, dbFile, jsonPath, dbPath, sizeBytes, createdAt: createdAt.toISOString() };
  } catch (err) {
    rmSync(tempDb, { force: true });
    for (const f of written) rmSync(f, { force: true });
    console.error('snapshot failed:', errorMessage(err));
    throw backupError('snapshot_failed');
  }
}

export interface BackupListEntry {
  id: number;
  kind: 'snapshot' | 'autolog';
  file: string;
  sizeBytes: number;
  createdAt: string;
  /** The file is still in the backups folder. */
  exists: boolean;
  /** Snapshots only: the full database copy next to the JSON is present. */
  dbCopy: boolean;
}

/** The rows of the backups page, newest first. `sizeBytes` is the recorded size; an auto-log file is also re-measured. */
export async function listBackups(app: AppContext): Promise<BackupListEntry[]> {
  const dir = backupsDir(app);
  return (await app.db
    .select()
    .from(backups)
    .orderBy(desc(backups.createdAt), desc(backups.id)))
    .map((row) => {
      const safe = SAFE_BACKUP_NAME.test(row.file);
      const full = safe ? path.join(dir, row.file) : null;
      const info = full && existsSync(full) ? statSync(full) : null;
      return {
        id: row.id,
        kind: row.kind,
        file: row.file,
        sizeBytes: row.kind === 'autolog' && info ? info.size : row.sizeBytes,
        createdAt: row.createdAt,
        exists: info !== null,
        dbCopy: row.kind === 'snapshot' && safe && existsSync(path.join(dir, row.file.replace(/\.json$/, '.db'))),
      };
    });
}
