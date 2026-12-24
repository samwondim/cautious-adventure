/**
 * The text of an unexpected error for the server log. Drizzle's query errors put the statement and every parameter in
 * their message (PIN hashes, the scan key, names), so only the database's own message underneath is taken from them.
 */
import { DrizzleQueryError } from 'drizzle-orm/errors';

export function errorMessage(err: unknown): string {
  if (err instanceof DrizzleQueryError) return err.cause instanceof Error ? err.cause.message : 'database query failed';
  return err instanceof Error ? err.message : 'unknown error';
}
