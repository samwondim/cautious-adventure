/**
 * Usage: npm run backup:snapshot [-- --storage storage]
 *
 * Writes a snapshot (legacy JSON plus a `pg_dump` copy) into <storage>/backups and records it, exactly like the
 * download button does. Meant for a nightly cron job. The database is `DATABASE_URL`; the folder comes from
 * STORAGE_DIR. Exit code 0 on success, 1 on failure, so cron can report it.
 */
import { parseArgs } from 'node:util';
import { closeDb, openDb } from '../src/db/client';
import { configFromEnv, databaseUrl } from '../src/server/context';
import { createSnapshot } from '../src/server/domain/backup';
import { DomainError } from '../src/server/domain/errors';
import { errorMessage } from '../src/server/errors';

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { storage: { type: 'string' } }, strict: true });
  const db = await openDb(databaseUrl());
  try {
    const config = { ...configFromEnv(), ...(values.storage ? { storageDir: values.storage } : {}) };
    const snap = await createSnapshot({ db, now: () => new Date(), config }, 'scheduled');
    console.log(`Snapshot ${snap.jsonFile} (${snap.sizeBytes} bytes) and ${snap.dbFile} written to ${config.storageDir}/backups`);
    return 0;
  } catch (err) {
    console.error(err instanceof DomainError ? `Snapshot failed (${err.code})` : errorMessage(err));
    return 1;
  } finally {
    await closeDb(db);
  }
}

await main().then(
  (code) => (process.exitCode = code),
  (err) => {
    console.error(errorMessage(err));
    process.exitCode = 1;
  },
);
