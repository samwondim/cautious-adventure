/**
 * Per-process application context: the database, the clock and the security
 * configuration. Everything in `src/server/auth` takes an `AppContext` so tests
 * can inject a temporary database and a fake clock.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { migrateDb, openDb, type Db } from '../db/client';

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

type Holder = { ctx?: AppContext };
const globalHolder = globalThis as typeof globalThis & { __originApp?: Holder };
const holder: Holder = (globalHolder.__originApp ??= {});

/** What Next sets in `NEXT_PHASE` while `next build` runs (`PHASE_PRODUCTION_BUILD` in next/constants). */
export const BUILD_PHASE = 'phase-production-build';

/**
 * The shared context. The database opens (and migrates) on first use, never at import time, and never during
 * `next build`: pre-rendering a page that touches the database before its first request-time call would otherwise open
 * whatever `DATABASE_PATH` names, by default the real `data/origin.db`, and migrate it. Pages use `pageAppContext()`.
 */
export function getAppContext(): AppContext {
  if (!holder.ctx) {
    if (process.env.NEXT_PHASE === BUILD_PHASE) {
      throw new Error('The database is not opened during next build. A page must await pageAppContext() (src/server/page-context.ts).');
    }
    const file = process.env.DATABASE_PATH ?? 'data/origin.db';
    // The database location is configuration, not an app source file: keep the bundler from tracing the project for it.
    mkdirSync(path.dirname(path.resolve(/* turbopackIgnore: true */ file)), { recursive: true });
    const db = openDb(file);
    migrateDb(db);
    holder.ctx = { db, now: () => new Date(), config: configFromEnv() };
  }
  return holder.ctx;
}

/** Replace the shared context (tests). Pass `null` to reset to the environment default. */
export function setAppContext(ctx: AppContext | null): void {
  holder.ctx = ctx ?? undefined;
}
