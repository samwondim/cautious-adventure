/**
 * The one reader of `change_counters` per server process (PORT_PLAN.md 22.2). While at least one stream is
 * subscribed it reads the version numbers every 250 ms and tells the listeners which topics moved; with none, the
 * timer stops. The numbers are kept by triggers, so it also sees writes made by another process.
 */
import { sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { LIVE_TOPICS, type LiveTopic } from '../../lib/live/topics';
import { errorMessage } from '../errors';

export const WATCH_INTERVAL_MS = 250;

export type Versions = Record<LiveTopic, number>;
export type VersionListener = (changed: ReadonlySet<LiveTopic>, versions: Versions) => void;

export interface Watcher {
  /** `versions` are the numbers as of now; `listener` is told about every later change. */
  subscribe(listener: VersionListener): Promise<{ versions: Versions; unsubscribe: () => void }>;
  /** Resolves when every read asked for so far has been handled. */
  settled(): Promise<void>;
  /** Whether the timer is running. */
  readonly running: boolean;
}

/** A read of all the counters. */
export function versionReader(db: Db): () => Promise<Versions> {
  return async () => {
    const rows = await db.execute<{ topic: string; version: number }>(sql`select topic, version from change_counters`);
    return Object.fromEntries(rows.map((r) => [r.topic, r.version])) as Versions;
  };
}

export function createWatcher(read: () => Promise<Versions>, intervalMs = WATCH_INTERVAL_MS): Watcher {
  const listeners = new Set<VersionListener>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let last: Versions | null = null;
  // Reads run one after another, so a tick can never tell the listeners about numbers older than the ones a new
  // subscriber was just given.
  let queue: Promise<unknown> = Promise.resolve();
  let ticking = false;

  function serial<T>(work: () => Promise<T>): Promise<T> {
    const result = queue.then(work);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function tick(): Promise<void> {
    let next: Versions;
    try {
      next = await read();
    } catch (err) {
      // For example the database is restarting: the next tick tries again.
      console.error('live watcher could not read the change counters:', errorMessage(err));
      return;
    }
    if (timer === null) return; // the last subscriber left while the read ran
    const changed = new Set(LIVE_TOPICS.filter((t) => next[t] !== last?.[t]));
    last = next;
    if (!changed.size) return;
    for (const listener of [...listeners]) {
      try {
        listener(changed, next);
      } catch (err) {
        console.error('live listener failed:', errorMessage(err));
      }
    }
  }

  /** A slow database must not pile up reads: a tick is skipped while the previous one is still waiting. */
  function onTimer(): void {
    if (ticking) return;
    ticking = true;
    void serial(tick).finally(() => {
      ticking = false;
    });
  }

  return {
    subscribe(listener) {
      return serial(async () => {
        const versions = await read();
        // `last` is left alone while the timer runs: the others have not been told about these numbers yet.
        if (timer === null) {
          last = versions;
          timer = setInterval(onTimer, intervalMs);
        }
        listeners.add(listener);
        return {
          versions,
          unsubscribe() {
            listeners.delete(listener);
            if (!listeners.size && timer !== null) {
              clearInterval(timer);
              timer = null;
              last = null;
            }
          },
        };
      });
    },
    async settled() {
      await queue;
    },
    get running() {
      return timer !== null;
    },
  };
}
