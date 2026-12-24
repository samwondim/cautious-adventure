/** One run id for all the schemas of a `vitest run`; afterwards any of them still there is dropped. */
import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { assertTestDatabase, schemaPrefix } from './database';

export default function setup() {
  process.env.ORIGIN_TEST_RUN = randomBytes(4).toString('hex');
  return async function teardown() {
    const client = postgres(assertTestDatabase(), { max: 1, onnotice: () => {} });
    try {
      const prefix = schemaPrefix().replaceAll('_', '\\_');
      const left = await client<{ name: string }[]>`SELECT nspname AS name FROM pg_namespace WHERE nspname LIKE ${`${prefix}%`}`;
      for (const { name } of left) await client.unsafe(`DROP SCHEMA "${name}" CASCADE`);
    } finally {
      await client.end();
    }
  };
}
