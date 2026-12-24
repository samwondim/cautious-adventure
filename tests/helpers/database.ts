/**
 * The tests run against a real PostgreSQL server. Every test app gets a schema of its own in the test database, so
 * test files can run side by side, and drops it afterwards. `TEST_DATABASE_URL` names the database (default: the
 * local server over its socket); its name must end in `_test`, because schemas are dropped in it.
 */
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import postgres from 'postgres';
import { closeDb, migrateDb, openDb, schemaOf, type Db } from '../../src/db/client';
import { libpqEnv } from '../../src/server/domain/pg-dump';

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://%2Ftmp/origin_test';

/** Schemas of one `vitest run` share a prefix, so the global teardown can drop any that a crashed test left. */
export const schemaPrefix = (): string => `t_${process.env.ORIGIN_TEST_RUN ?? 'solo'}_`;

export function assertTestDatabase(url: string = TEST_DATABASE_URL): string {
  const name = new URL(url.replace(/\/\/[^/]*/, '//host')).pathname.slice(1);
  if (!name.endsWith('_test')) throw new Error(`The tests only run against a database whose name ends in _test, not "${name}".`);
  return url;
}

async function admin(statement: string): Promise<void> {
  const client = postgres(assertTestDatabase(), { max: 1, onnotice: () => {} });
  try {
    await client.unsafe(statement);
  } finally {
    await client.end();
  }
}

export interface TestSchema {
  name: string;
  db: Db;
  /** A `DATABASE_URL` whose connections land in this schema. */
  url: string;
  drop(): Promise<void>;
}

/** A new, empty schema and a handle on it; migrated unless `migrate` is false. */
export async function createTestSchema({ migrate = true } = {}): Promise<TestSchema> {
  const name = `${schemaPrefix()}${randomBytes(6).toString('hex')}`;
  await admin(`CREATE SCHEMA "${name}"`);
  const db = await openDb(assertTestDatabase(), { schema: name, max: 4 });
  const drop = async () => {
    await closeDb(db);
    await admin(`DROP SCHEMA IF EXISTS "${name}" CASCADE`);
  };
  try {
    if (migrate) await migrateDb(db);
  } catch (err) {
    await drop();
    throw err;
  }
  return { name, db, url: `${TEST_DATABASE_URL}?search_path=${name}`, drop };
}

/** A statement written as text, for checks that look past the app's own queries. `?` marks a parameter. */
export async function query<T = Record<string, unknown>>(db: Db, statement: string, ...params: (string | number | boolean | null)[]): Promise<T[]> {
  let n = 0;
  const rows = await db.$client.unsafe(statement.replace(/\?/g, () => `$${++n}`), params);
  return [...rows] as unknown as T[];
}

/**
 * Restore a snapshot's database copy over the schema it was taken from, which is dropped first. Proves the copy can be
 * restored on its own, and lets a test read what is in it through `db`.
 */
export async function restoreCopy(db: Db, file: string): Promise<void> {
  await db.$client.unsafe(`DROP SCHEMA "${schemaOf(db)}" CASCADE`);
  const env = libpqEnv(db);
  await promisify(execFile)(process.env.PG_RESTORE || 'pg_restore', ['--exit-on-error', '--no-owner', `--dbname=${env.PGDATABASE}`, file], { env });
}

/** How many rows a table holds; 0 when the table was never created. */
export async function rowCount(db: Db, table: string): Promise<number> {
  const [found] = await query<{ t: string | null }>(db, 'SELECT to_regclass(?)::text AS t', table);
  if (found!.t === null) return 0;
  return (await query<{ n: number }>(db, `SELECT count(*) AS n FROM "${table}"`))[0]!.n;
}
