/**
 * The one reader of `change_counters` per server process (PORT_PLAN.md 22.2). While at least one stream is
 * subscribed it reads the version numbers every 250 ms and tells the listeners which topics moved; with none, the
 * timer stops. The numbers are kept by triggers, so it also sees writes made by another process.
 */
import type { Db } from '../../db/client';
import { LIVE_TOPICS, type LiveTopic } from '../../lib/live/topics';

export const WATCH_INTERVAL_MS = 250;

export type Versions = Record<LiveTopic, number>;
export type VersionListener = (changed: ReadonlySet<LiveTopic>, versions: Versions) => void;

export interface Watcher {
  /** `versions` are the numbers as of now; `listener` is told about every later change. */
  subscribe(listener: VersionListener): { versions: Versions; unsubscribe: () => void };
  /** Whether the timer is running. */
  readonly running: boolean;
}

/** A read of all the counters through one prepared statement. */
export function versionReader(db: Db): () => Versions {
  const statement = db.$client.prepare('SELECT topic, version FROM change_counters');
  return () => Object.fromEntries((statement.all() as { topic: string; version: number }[]).map((r) => [r.topic, r.version])) as Versions;
}

export function createWatcher(read: () => Versions, intervalMs = WATCH_INTERVAL_MS): Watcher {
  const listeners = new Set<VersionListener>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let last: Versions | null = null;

  function tick(): void {
    let next: Versions;
    try {
      next = read();
    } catch (err) {
      // For example the database is locked by a restore: the next tick tries again.
      console.error('live watcher could not read the change counters:', err instanceof Error ? err.message : 'unknown error');
      return;
    }
    const changed = new Set(LIVE_TOPICS.filter((t) => next[t] !== last?.[t]));
    last = next;
    if (!changed.size) return;
    for (const listener of [...listeners]) {
      try {
        listener(changed, next);
      } catch (err) {
        console.error('live listener failed:', err instanceof Error ? err.message : 'unknown error');
      }
    }
  }

  return {
    subscribe(listener) {
      const versions = read();
      // `last` is left alone while the timer runs: the others have not been told about these numbers yet.
      if (timer === null) {
        last = versions;
        timer = setInterval(tick, intervalMs);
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
    },
    get running() {
      return timer !== null;
    },
  };
}
