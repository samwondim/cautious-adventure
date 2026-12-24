/**
 * Usage: npm run db:import -- <snapshot.json> <receipts-folder> [--storage storage] [--allow-renamed-staff]
 *
 * Restoring one of this app's own backups: add --allow-renamed-staff, which accepts a staff ID that appears
 * under two names (an account renamed since old orders) and uses the most recent name.
 *
 * Fills the database named by `DATABASE_URL` from a legacy snapshot and copies the receipt photos.
 * Refuses a database that already holds data, and an existing receipts folder. Verification
 * runs before anything is committed; if a check fails, no row and no photo is kept.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { closeDb, openDb } from '../src/db/client';
import { databaseUrl } from '../src/server/context';
import { errorMessage } from '../src/server/errors';
import { runImport } from '../src/server/import/run-import';
import { loadSnapshot } from '../src/server/import/snapshot';
import { verifyImport, type VerifyResult } from '../src/server/import/verify';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    storage: { type: 'string', default: 'storage' },
    fixtures: { type: 'string', default: 'data/fixtures' },
    'allow-renamed-staff': { type: 'boolean', default: false },
  },
});

const [snapshotFile, receiptsDir] = positionals;
if (!snapshotFile || !receiptsDir) {
  console.error('Usage: npm run db:import -- <snapshot.json> <receipts-folder> [--storage storage]');
  process.exit(2);
}

function printVerify(result: VerifyResult): boolean {
  for (const c of result.checks) {
    const detail = c.ok ? String(JSON.stringify(c.actual)) : `expected ${JSON.stringify(c.expected)}, got ${JSON.stringify(c.actual)}`;
    console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.name}: ${detail}`);
  }
  console.log('  Known anomalies (reported, not failures):');
  for (const [k, v] of Object.entries(result.anomalies)) console.log(`        ${k}: ${v}`);
  return result.checks.every((c) => c.ok);
}

console.log(`Reading ${snapshotFile} ...`);
const snapshot = loadSnapshot(snapshotFile);
let verified: VerifyResult | undefined;

const db = await openDb(databaseUrl());
let report;
try {
  report = await runImport({
    snapshot,
    receiptsDir,
    db,
    storageDir: values.storage,
    nameConflict: values['allow-renamed-staff'] ? 'latest' : 'throw',
    beforeCommit: async (tx, tmpReceipts) => {
      console.log('Verifying ...');
      verified = await verifyImport(snapshot, tx, tmpReceipts);
      if (!printVerify(verified)) throw new Error('Verification failed; nothing was written.');
    },
  });
} catch (err) {
  console.error(errorMessage(err));
  await closeDb(db);
  process.exit(1);
}
await closeDb(db);

mkdirSync(values.fixtures, { recursive: true });
const fixtureFile = path.join(values.fixtures, 'daily-totals.json');
writeFileSync(fixtureFile, JSON.stringify(verified!.dailyTotals, null, 2));

console.log(`\nImported snapshot generated ${report.generatedAt} into the database`);
console.log('Counts:', report.counts);
console.log(`Receipt photos copied: ${report.receiptFilesCopied}; unexpected extra files ignored: ${report.extraReceiptFiles.length}`);
console.log('\nStaff rebuilt (all inactive, no PIN; create the admin with the bootstrap command in phase 2):');
for (const s of report.staff) console.log(`  ${String(s.id).padStart(3)}  ${s.name.padEnd(14)} ${s.role.padEnd(9)} seen as ${s.seenAs.join(', ')}`);
console.log(`\nMenu items whose photo was lost (image cleared): ${report.menuItemsWithLostPhotos.map((m) => m.name).join(', ') || 'none'}`);
console.log(`Orders still pending in the snapshot (review in the cashier screen): ${report.pendingOrders.map((o) => `#${o.id} table ${o.tableNo}`).join(', ') || 'none'}`);
console.log(`Per-day totals fixture: ${fixtureFile}`);
