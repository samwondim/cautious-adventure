/**
 * What the live streams of one process share (PORT_PLAN.md 22.2): the watcher and the count of open streams, for
 * the limits. Kept on `globalThis`, so two bundles of the server code still share one.
 */
import type { AppContext } from '../context';
import { createWatcher, versionReader, type Watcher } from './watcher';

export const MAX_STREAMS_PER_SESSION = 4;
export const MAX_STREAMS = 100;

export interface Slot {
  /** Give the place back. `close` is never called afterwards. */
  release(): void;
}

export interface Hub {
  watcher: Watcher;
  /** A place for one more stream of this session, or null past a limit. `close` ends the stream on shutdown. */
  open(sessionId: string, close: () => void): Slot | null;
  readonly size: number;
  /** Count a stream's pending work (a session check, the first read) towards `settled`. */
  track(work: Promise<unknown>): void;
  /** Resolves when no stream or watcher work is pending. */
  settled(): Promise<void>;
  /** Set for good by `shutdown`: no stream is opened any more. */
  readonly stopping: boolean;
  /** Close every stream and refuse new ones. */
  shutdown(): void;
}

function createHub(app: AppContext, stopped: boolean): Hub {
  let stopping = stopped;
  const streams = new Set<{ sessionId: string; close: () => void }>();
  const pending = new Set<Promise<unknown>>();
  const watcher = createWatcher(versionReader(app.db));
  return {
    watcher,
    track(work) {
      pending.add(work);
      const done = () => void pending.delete(work);
      work.then(done, done);
    },
    async settled() {
      // A settled read can start a session check, and a check another read: go round until both are quiet.
      do {
        await watcher.settled();
        await Promise.allSettled([...pending]);
      } while (pending.size);
    },
    open(sessionId, close) {
      if (stopping || streams.size >= MAX_STREAMS) return null;
      let mine = 0;
      for (const s of streams) if (s.sessionId === sessionId) mine++;
      if (mine >= MAX_STREAMS_PER_SESSION) return null;
      const entry = { sessionId, close };
      streams.add(entry);
      return { release: () => void streams.delete(entry) };
    },
    get size() {
      return streams.size;
    },
    get stopping() {
      return stopping;
    },
    shutdown() {
      stopping = true;
      for (const s of [...streams]) s.close();
    },
  };
}

interface Registry {
  hubs: WeakMap<AppContext, Hub>;
  open: Set<Hub>;
  stopping: boolean;
}

const holder = globalThis as typeof globalThis & { __originLive?: Registry };
const registry: Registry = holder.__originLive ?? createRegistry();

/** Once per process, however many bundles load this module. */
function createRegistry(): Registry {
  const created: Registry = { hubs: new WeakMap(), open: new Set(), stopping: false };
  holder.__originLive = created;
  hookShutdown(created);
  return created;
}

/**
 * `next start` waits for open responses before it exits, and a live stream never ends by itself: close them when the
 * process is told to stop, and open no more. A screen that reconnects over a connection it still holds would otherwise
 * keep the old process alive. Only when something else already handles the signal, because a listener of our own would
 * otherwise stop Node from exiting at all.
 */
function hookShutdown(registry: Registry): void {
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    if (process.listenerCount(signal) > 0) {
      process.once(signal, () => {
        registry.stopping = true;
        for (const hub of registry.open) hub.shutdown();
      });
    }
  }
}

export function getHub(app: AppContext): Hub {
  let hub = registry.hubs.get(app);
  if (!hub) {
    hub = createHub(app, registry.stopping);
    registry.hubs.set(app, hub);
    registry.open.add(hub);
  }
  return hub;
}
