/**
 * Per-process application context: the database, the clock and the security
 * configuration. Everything in `src/server/auth` takes an `AppContext` so tests
 * can inject a temporary database and a fake clock.
 */
import { closeDb, migrateDb, openDb, type Db } from '../db/client';

export interface AppConfig {
  /** Read the client address from `X-Forwarded-For`. Only enable behind a reverse proxy that sets it. */
  trustProxy: boolean;
  /** Extra origins (besides the request's own host) allowed to send state-changing requests. */
  allowedOrigins: string[];
  /** Mark the session cookie `Secure`. On in production, because the app must be served over HTTPS. */
  secureCookies: boolean;
  /** Folder holding `receipts/` (and later `menu/`, `backups/`). Never inside `public/`. */
  storageDir: string;
}

export interface AppContext {
  db: Db;
  now: () => Date;
  config: AppConfig;
}

export function configFromEnv(env: Record<string, string | undefined> = process.env): AppConfig {
  return {
    trustProxy: env.TRUST_PROXY === 'true',
    allowedOrigins: (env.APP_ORIGIN ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    secureCookies: env.NODE_ENV === 'production',
    storageDir: env.STORAGE_DIR?.trim() || 'storage',
  };
}

type Holder = { ctx?: AppContext; opening?: Promise<AppContext> };
const globalHolder = globalThis as typeof globalThis & { __originApp?: Holder };
const holder: Holder = (globalHolder.__originApp ??= {});

/** What Next sets in `NEXT_PHASE` while `next build` runs (`PHASE_PRODUCTION_BUILD` in next/constants). */
export const BUILD_PHASE = 'phase-production-build';

/** The database the app and the scripts work on. There is no default: a wrong database is worse than none. */
export function databaseUrl(env: Record<string, string | undefined> = process.env): string {
  const url = env.DATABASE_URL?.trim();
  if (!url) throw new Error('DATABASE_URL is not set. Give the PostgreSQL database, for example postgres://user:password@host:5432/origin.');
  return url;
}

async function openContext(): Promise<AppContext> {
  const db = await openDb(databaseUrl());
  try {
    await migrateDb(db);
  } catch (err) {
    await closeDb(db);
    throw err;
  }
  return { db, now: () => new Date(), config: configFromEnv() };
}

/**
 * The shared context. The database opens (and migrates) on first use, never at import time, and never during
 * `next build`: pre-rendering a page that touches the database before its first request-time call would otherwise open
 * whatever `DATABASE_URL` names and migrate it. Pages use `pageAppContext()`. The build refusal is thrown at once, not
 * as a rejected promise.
 */
export function getAppContext(): Promise<AppContext> {
  if (holder.ctx) return Promise.resolve(holder.ctx);
  if (process.env.NEXT_PHASE === BUILD_PHASE) {
    throw new Error('The database is not opened during next build. A page must await pageAppContext() (src/server/page-context.ts).');
  }
  // One attempt at a time; a failed one (the database is still starting) is forgotten, so the next request tries again.
  holder.opening ??= openContext().then(
    (ctx) => (holder.ctx ??= ctx),
    (err) => {
      holder.opening = undefined;
      throw err;
    },
  );
  return holder.opening;
}

/** Replace the shared context (tests). Pass `null` to reset to the environment default. */
export function setAppContext(ctx: AppContext | null): void {
  holder.ctx = ctx ?? undefined;
  holder.opening = undefined;
}
