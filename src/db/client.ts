/**
 * The database handle (PostgreSQL through postgres.js and Drizzle), migrations, and the two kinds of transaction
 * the app relies on.
 *
 * `writeTransaction` gives writers what SQLite gave them for free: one at a time. A rule that reads and then writes
 * ("no open order on this table", "not the last admin", the lockout counter) is only true if nothing commits in
 * between, so every such transaction takes the same advisory lock. `readTransaction` gives a report that needs
 * several queries one view of the data.
 */
import { sql } from 'drizzle-orm';
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import path from 'node:path';
import postgres from 'postgres';
import * as schema from './schema';

export type Db = PostgresJsDatabase<typeof schema> & { $client: postgres.Sql };
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export const MIGRATIONS_DIR = path.join(process.cwd(), 'src/db/migrations');

// First key of `pg_advisory_lock(int, int)`; the second is the schema, so two schemas never wait for each other.
const WRITE_LOCK = 0x0121_0001;
const MIGRATE_LOCK = 0x0121_0002;

export interface OpenOptions {
  /** The schema to work in instead of the server's default (`public`). The tests give each app its own. */
  schema?: string;
  /** Largest number of connections. */
  max?: number;
}

/** `bigint` (every id, count and sum) and `numeric` (averages) as JavaScript numbers: nothing here nears 2^53. */
const numberType = { to: 20, from: [20, 1700], serialize: (v: number) => String(v), parse: (v: string) => Number(v) };

/** Open the database named by a `postgres://` URL and check that it answers. */
export async function openDb(url: string, options: OpenOptions = {}): Promise<Db> {
  const client = postgres(url, {
    max: options.max ?? 10,
    types: { number: numberType },
    onnotice: () => {}, // "already exists, skipping" from the migrator
    connection: { application_name: 'origin', ...(options.schema ? { search_path: options.schema } : {}) },
  });
  try {
    await client`select 1`;
  } catch (err) {
    await client.end({ timeout: 1 });
    throw err;
  }
  return drizzle(client, { schema });
}

export async function closeDb(db: Db): Promise<void> {
  await db.$client.end({ timeout: 5 });
}

/** The schema this handle was opened for, or null for the server's default. */
export function schemaOf(db: Db): string | null {
  const value = (db.$client.options.connection as Record<string, unknown>).search_path;
  return typeof value === 'string' ? value : null;
}

/** Apply the pending migrations. Safe when the app and a script start at the same moment. */
export async function migrateDb(db: Db): Promise<void> {
  const own = schemaOf(db);
  const lock = await db.$client.reserve();
  try {
    await lock`select pg_advisory_lock(${MIGRATE_LOCK}, hashtext(current_schema()))`;
    try {
      await migrate(db, { migrationsFolder: MIGRATIONS_DIR, migrationsSchema: own ?? 'drizzle' });
    } finally {
      await lock`select pg_advisory_unlock(${MIGRATE_LOCK}, hashtext(current_schema()))`;
    }
  } finally {
    lock.release();
  }
}

// Writers of this process wait here, not on a connection, so they can never use up the pool while the one holding
// the lock needs another connection (a reset takes its snapshot that way). On `globalThis`: Next may load this
// module more than once.
const holder = globalThis as typeof globalThis & { __originWriters?: WeakMap<Db, Promise<unknown>> };
const writers = (holder.__originWriters ??= new WeakMap());

/**
 * Run `work` in a transaction while no other write transaction runs, in this process or another. Inside `work` use
 * only `tx`, and never start a second write transaction: it would wait for this one for ever.
 */
export function writeTransaction<T>(db: Db, work: (tx: Tx) => Promise<T>): Promise<T> {
  const result = (writers.get(db) ?? Promise.resolve()).then(() =>
    db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(${WRITE_LOCK}, hashtext(current_schema()))`);
      return work(tx);
    }),
  );
  writers.set(
    db,
    result.then(
      () => undefined,
      () => undefined,
    ),
  );
  return result;
}

/** Run several reads against one snapshot of the data. Inside `work` use only `tx`. */
export function readTransaction<T>(db: Db, work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(work, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}
