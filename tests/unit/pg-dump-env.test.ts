/** `pg_dump` gets the connection through its environment, so a password never appears in the process list. */
import postgres from 'postgres';
import { describe, expect, it } from 'vitest';
import type { Db } from '../../src/db/client';
import { libpqEnv } from '../../src/server/domain/pg-dump';

const envFor = (url: string) => libpqEnv({ $client: postgres(url) } as unknown as Db); // postgres() connects only on the first query

describe('libpqEnv', () => {
  it('reads host, port, database, user and password from a DATABASE_URL', () => {
    expect(envFor('postgres://origin:0a1b2c@postgres:5432/origin')).toMatchObject({ PGHOST: 'postgres', PGPORT: '5432', PGDATABASE: 'origin', PGUSER: 'origin', PGPASSWORD: '0a1b2c' });
  });

  it('gives a socket URL as the socket folder', () => {
    expect(envFor('postgresql://me@%2Ftmp/origin_dev')).toMatchObject({ PGHOST: '/tmp', PGDATABASE: 'origin_dev', PGUSER: 'me' });
  });
});
