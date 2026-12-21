/**
 * Usage: npm run db:verify -- <snapshot.json> [--db data/origin.db] [--receipts storage/receipts]
 *
 * Re-runs the import checks against an existing database (read-only).
 */
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { parseArgs } from 'node:util';
import * as schema from '../src/db/schema';
import { loadSnapshot } from '../src/server/import/snapshot';
import { verifyImport } from '../src/server/import/verify';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    db: { type: 'string', default: 'data/origin.db' },
    receipts: { type: 'string', default: 'storage/receipts' },
  },
});

const [snapshotFile] = positionals;
if (!snapshotFile) {
  console.error('Usage: npm run db:verify -- <snapshot.json> [--db data/origin.db] [--receipts storage/receipts]');
  process.exit(2);
}

const sqlite = new Database(values.db, { readonly: true, fileMustExist: true });
const db = drizzle(sqlite, { schema });
const result = verifyImport(loadSnapshot(snapshotFile), db, values.receipts);
sqlite.close();

let ok = true;
for (const c of result.checks) {
  ok &&= c.ok;
  const detail = c.ok ? JSON.stringify(c.actual) : `expected ${JSON.stringify(c.expected)}, got ${JSON.stringify(c.actual)}`;
  console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${detail}`);
}
console.log('Known anomalies:', result.anomalies);
process.exit(ok ? 0 : 1);
