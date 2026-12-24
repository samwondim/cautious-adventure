/** `pg_dump` as a child process: the full copy of the database that sits beside every snapshot. */
import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { schemaOf, type Db } from '../../db/client';

const run = promisify(execFile);
const TIMEOUT_MS = 5 * 60_000;

/**
 * The connection of `db` (which came from `DATABASE_URL`) as libpq environment variables. Never as arguments: those
 * are visible to every user of the machine, and they would carry the password.
 */
export function libpqEnv(db: Db): NodeJS.ProcessEnv {
  const o = db.$client.options as typeof db.$client.options & { path?: string | false };
  return {
    ...process.env,
    PGHOST: o.path ? path.dirname(o.path) : o.host[0]!,
    PGPORT: String(o.port[0]),
    PGDATABASE: String(o.database),
    PGUSER: String(o.user),
    ...(o.pass ? { PGPASSWORD: String(o.pass) } : {}),
    ...(o.ssl ? { PGSSLMODE: typeof o.ssl === 'string' ? o.ssl : 'require' } : {}),
  };
}

/**
 * Write a custom-format dump (restored with `pg_restore`) into `file`, as of the exported snapshot `snapshotId`.
 * `PG_DUMP` names the program when it is not on the PATH; its version must not be older than the server's.
 */
export async function pgDump(db: Db, file: string, snapshotId: string): Promise<void> {
  const schema = schemaOf(db);
  await run(
    process.env.PG_DUMP || 'pg_dump',
    ['--format=custom', '--no-password', `--snapshot=${snapshotId}`, ...(schema ? [`--schema=${schema}`] : []), `--file=${file}`],
    { env: libpqEnv(db), timeout: TIMEOUT_MS },
  );
}
