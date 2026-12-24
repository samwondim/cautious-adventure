/** What an unexpected database error puts in the server log: the database's message, never the parameters. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { staff } from '../../src/db/schema';
import { errorMessage } from '../../src/server/errors';
import { createTestApp, type TestApp } from '../helpers/app';

let app: TestApp;
beforeEach(async () => {
  app = await createTestApp();
});
afterEach(() => app.cleanup());

describe('errorMessage', () => {
  it('keeps the values of a failed query out of the message', async () => {
    await app.addStaff({ name: 'Abel', pin: null });
    const failed = await app.db
      .insert(staff)
      .values({ name: 'Abel', role: 'cashier', pinHash: 'a-secret-hash' })
      .then(
        () => null,
        (err: unknown) => err,
      );
    expect(String(failed)).toContain('a-secret-hash'); // what Drizzle's own message would have logged
    expect(errorMessage(failed)).toBe('duplicate key value violates unique constraint "staff_name_unique"');
  });

  it('passes other errors through', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('boom')).toBe('unknown error');
  });
});
