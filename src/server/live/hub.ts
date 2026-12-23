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
  closeAll(): void;
}

function createHub(app: AppContext): Hub {
  const streams = new Set<{ sessionId: string; close: () => void }>();
  return {
    watcher: createWatcher(versionReader(app.db)),
    open(sessionId, close) {
      if (streams.size >= MAX_STREAMS) return null;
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
    closeAll() {
      for (const s of [...streams]) s.close();
    },
  };
}

interface Registry {
  hubs: WeakMap<AppContext, Hub>;
  open: Set<Hub>;
  shutdownHooked: boolean;
}

const holder = globalThis as typeof globalThis & { __originLive?: Registry };
const registry: Registry = (holder.__originLive ??= { hubs: new WeakMap(), open: new Set(), shutdownHooked: false });

/**
 * `next start` waits for open responses before it exits, and a live stream never ends by itself: close them when the
 * process is told to stop. Only when something else already handles the signal, because a listener of our own would
 * otherwise stop Node from exiting at all.
 */
function hookShutdown(): void {
  if (registry.shutdownHooked) return;
  registry.shutdownHooked = true;
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    if (process.listenerCount(signal) > 0) {
      process.once(signal, () => {
        for (const hub of registry.open) hub.closeAll();
      });
    }
  }
}

export function getHub(app: AppContext): Hub {
  let hub = registry.hubs.get(app);
  if (!hub) {
    hub = createHub(app);
    registry.hubs.set(app, hub);
    registry.open.add(hub);
    hookShutdown();
  }
  return hub;
}
