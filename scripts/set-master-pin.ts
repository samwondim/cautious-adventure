/**
 * Usage: npm run reset:set-pin [-- --db data/origin.db]
 *
 * Sets the master reset PIN (setting `master_reset_pin_hash`, a bcrypt hash). Needed after a restore from a
 * downloaded backup, which never contains the hash. The PIN is read from stdin, never from the command line:
 * type it at the hidden prompt (asked twice), or pipe it in (`printf '%s' "$PIN" | npm run reset:set-pin`).
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { migrateDb, openDb } from '../src/db/client';
import { hashPin, isValidPinFormat } from '../src/server/auth/pin';
import { setSetting } from '../src/server/domain/settings';
import { readHidden, readPipedPin } from './read-pin';

async function main(): Promise<number> {
  const { values } = parseArgs({ options: { db: { type: 'string' } }, strict: true });
  let pin: string;
  if (process.stdin.isTTY) {
    pin = await readHidden('Master reset PIN (4 to 6 digits, hidden): ');
    if (pin !== (await readHidden('Repeat PIN: '))) {
      console.error('The PINs do not match.');
      return 1;
    }
  } else {
    pin = await readPipedPin();
  }
  if (!isValidPinFormat(pin)) {
    console.error('The PIN must be 4 to 6 digits.');
    return 1;
  }
  const file = values.db ?? process.env.DATABASE_PATH ?? 'data/origin.db';
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = openDb(file);
  try {
    migrateDb(db);
    setSetting(db, 'master_reset_pin_hash', await hashPin(pin));
    console.log(`Master reset PIN set in ${file}.`);
    return 0;
  } finally {
    db.$client.close();
  }
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
