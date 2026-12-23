import { connection } from 'next/server';
import { getAppContext, type AppContext } from './context';

/**
 * The context for pages and other server components. `connection()` ends pre-rendering here, before the database is
 * touched: better-sqlite3 is synchronous, so a query placed ahead of the first request-time call (`cookies()` and the
 * like) would otherwise run at `next build` (see the Next docs on `connection()`). Route handlers and Server Actions run
 * only on a request and may call `getAppContext()` directly.
 */
export async function pageAppContext(): Promise<AppContext> {
  await connection();
  return getAppContext();
}
