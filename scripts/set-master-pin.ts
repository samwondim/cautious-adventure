/**
 * Usage: npm run reset:set-pin
 *
 * The database is `DATABASE_URL`.
 *
 * Sets the master reset PIN (setting `master_reset_pin_hash`, a bcrypt hash). Needed after a restore from a
 * downloaded backup, which never contains the hash. The PIN is read from stdin, never from the command line:
 * type it at the hidden prompt (asked twice), or pipe it in (`printf '%s' "$PIN" | npm run reset:set-pin`).
 */
import { parseArgs } from 'node:util';
import { closeDb, migrateDb, openDb } from '../src/db/client';
import { hashPin, isValidPinFormat } from '../src/server/auth/pin';
import { databaseUrl } from '../src/server/context';
import { errorMessage } from '../src/server/errors';
import { setSetting } from '../src/server/domain/settings';
import { readHidden, readPipedPin } from './read-pin';

async function main(): Promise<number> {
  parseArgs({ options: {}, strict: true });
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
  const db = await openDb(databaseUrl());
  try {
    await migrateDb(db);
    await setSetting(db, 'master_reset_pin_hash', await hashPin(pin));
    console.log('Master reset PIN set.');
    return 0;
  } finally {
    await closeDb(db);
  }
}

await main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(errorMessage(err));
    process.exit(1);
  },
);
