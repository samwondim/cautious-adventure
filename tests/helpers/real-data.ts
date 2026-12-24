/**
 * The real data: the legacy snapshot and its receipt photos, imported into a schema of the test database, and the
 * per-day totals fixture. All are secrets kept outside git, so tests that need them skip themselves elsewhere. The
 * snapshot and the photos are only read.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { configFromEnv, type AppContext } from '../../src/server/context';
import { runImport } from '../../src/server/import/run-import';
import { loadSnapshot } from '../../src/server/import/snapshot';
import { createTestSchema } from './database';

export const SNAPSHOT = process.env.ORIGIN_SNAPSHOT ?? '/Users/prom2/Downloads/snapshot_manual_2026-12-18_110032.json';
export const RECEIPTS = process.env.ORIGIN_RECEIPTS ?? path.join(process.cwd(), 'data/dev/storage/receipts');
export const FIXTURE = process.env.ORIGIN_DAILY_FIXTURE ?? path.join(process.cwd(), 'data/fixtures/daily-totals.json');
export const HAVE_SNAPSHOT = existsSync(SNAPSHOT) && existsSync(RECEIPTS);
export const HAVE_REAL_DATA = HAVE_SNAPSHOT && existsSync(FIXTURE);

if (!HAVE_REAL_DATA) {
  console.warn(`NOTE: real-data tests are SKIPPED (need ${SNAPSHOT}, ${RECEIPTS} and ${FIXTURE}).`);
}

export interface DayFixture {
  orders: number;
  itemsTotalCents: number;
  tipCents: number;
  grandTotalCents: number;
  byMethodCents: Record<string, number>;
}

export const loadFixture = (): Record<string, DayFixture> => JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, DayFixture>;

/** The snapshot imported into a schema of its own, with a copy of the photos. `close` drops both. */
export async function openRealData(): Promise<AppContext & { close(): Promise<void> }> {
  const dir = mkdtempSync(path.join(tmpdir(), 'origin-real-'));
  // The importer reads the photos it needs from a copy, so the originals cannot be touched.
  const receipts = path.join(dir, 'in-receipts');
  cpSync(RECEIPTS, receipts, { recursive: true });
  const storageDir = path.join(dir, 'storage');
  const { db, drop } = await createTestSchema();
  const close = async () => {
    await drop();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    await runImport({ snapshot: loadSnapshot(SNAPSHOT), receiptsDir: receipts, db, storageDir });
  } catch (err) {
    await close();
    throw err;
  }
  return { db, now: () => new Date('2026-12-21T08:00:00.000Z'), config: { ...configFromEnv({}), storageDir }, close };
}
