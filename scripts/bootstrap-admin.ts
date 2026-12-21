/**
 * Usage: npm run staff:bootstrap -- --name <name> [--force] [--db data/origin.db]
 *
 * Creates an active admin account. The PIN is read from stdin and never taken
 * from the command line: type it at the hidden prompt, or pipe it in
 * (`printf '%s' "$PIN" | npm run staff:bootstrap -- --name Owner`).
 * Refuses if the name is taken, or if an active admin exists and --force is absent.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { migrateDb, openDb } from '../src/db/client';
import { BootstrapError, bootstrapAdmin } from '../src/server/auth/bootstrap';
import { readHidden, readPipedPin } from './read-pin';

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      name: { type: 'string' },
      force: { type: 'boolean', default: false },
      db: { type: 'string' },
    },
    strict: true,
  });
  if (!values.name) {
    console.error('Usage: npm run staff:bootstrap -- --name <name> [--force] [--db data/origin.db]');
    return 2;
  }

  let pin: string;
  if (process.stdin.isTTY) {
    pin = await readHidden('PIN (4 to 6 digits, hidden): ');
    const again = await readHidden('Repeat PIN: ');
    if (pin !== again) {
      console.error('The PINs do not match.');
      return 1;
    }
  } else {
    pin = await readPipedPin();
  }

  const file = values.db ?? process.env.DATABASE_PATH ?? 'data/origin.db';
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = openDb(file);
  try {
    migrateDb(db);
    const admin = await bootstrapAdmin(db, { name: values.name, pin, force: values.force });
    console.log(`Created admin "${admin.name}" (id ${admin.id}) in ${file}.`);
    return 0;
  } catch (err) {
    if (err instanceof BootstrapError) {
      console.error(`Refused (${err.code}): ${err.message}`);
      return 1;
    }
    throw err;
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
