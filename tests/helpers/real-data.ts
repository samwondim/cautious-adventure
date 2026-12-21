/** The local real-data copy and the per-day fixture. Both are gitignored, so tests that need them skip themselves elsewhere. */
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Db } from '../../src/db/client';
import * as schema from '../../src/db/schema';
import { configFromEnv, type AppContext } from '../../src/server/context';

export const REAL_DB = process.env.ORIGIN_REAL_DB ?? path.join(process.cwd(), 'data/dev/origin-dev.db');
export const FIXTURE = process.env.ORIGIN_DAILY_FIXTURE ?? path.join(process.cwd(), 'data/fixtures/daily-totals.json');
export const HAVE_REAL_DATA = existsSync(REAL_DB) && existsSync(FIXTURE);

if (!HAVE_REAL_DATA) {
  console.warn(`NOTE: real-data tests are SKIPPED (need ${path.relative(process.cwd(), REAL_DB)} and ${path.relative(process.cwd(), FIXTURE)}, both gitignored).`);
}

export interface DayFixture {
  orders: number;
  itemsTotalCents: number;
  tipCents: number;
  grandTotalCents: number;
  byMethodCents: Record<string, number>;
}

export const loadFixture = (): Record<string, DayFixture> => JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, DayFixture>;

/** The real-data copy, opened read-only: a test can never change it. */
export function openRealData(): AppContext & { close(): void } {
  const sqlite = new Database(REAL_DB, { readonly: true, fileMustExist: true });
  const db = drizzle(sqlite, { schema }) as Db;
  return { db, now: () => new Date('2026-12-21T08:00:00.000Z'), config: { ...configFromEnv({}), storageDir: path.join(process.cwd(), 'data/dev/storage') }, close: () => sqlite.close() };
}
