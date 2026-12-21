/**
 * Usage: npm run backup:snapshot [-- --db data/origin.db] [--storage storage]
 *
 * Writes a snapshot (legacy JSON plus a SQLite copy) into <storage>/backups and records it, exactly like the
 * download button does. Meant for a nightly cron job. Defaults come from DATABASE_PATH and STORAGE_DIR.
 * Exit code 0 on success, 1 on failure, so cron can report it.
 */
import { existsSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { openDb } from '../src/db/client';
import { configFromEnv } from '../src/server/context';
import { createSnapshot } from '../src/server/domain/backup';
import { DomainError } from '../src/server/domain/errors';

const { values } = parseArgs({ options: { db: { type: 'string' }, storage: { type: 'string' } }, strict: true });
const file = values.db ?? process.env.DATABASE_PATH ?? 'data/origin.db';
if (!existsSync(file)) {
  console.error(`Database not found: ${file}`);
  process.exit(1);
}
const db = openDb(file);
try {
  const config = { ...configFromEnv(), ...(values.storage ? { storageDir: values.storage } : {}) };
  const snap = createSnapshot({ db, now: () => new Date(), config }, 'scheduled');
  console.log(`Snapshot ${snap.jsonFile} (${snap.sizeBytes} bytes) and ${snap.dbFile} written to ${config.storageDir}/backups`);
} catch (err) {
  console.error(err instanceof DomainError ? `Snapshot failed (${err.code})` : err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  db.$client.close();
}
