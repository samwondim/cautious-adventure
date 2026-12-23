/**
 * The tab's one connection to `GET /api/v1/live` (PORT_PLAN.md 22.2), free of React so it can be tested with fake
 * timers and a fake `EventSource`.
 *
 * It is `live` from the first `versions` event, not from the moment the socket opens, so a proxy that holds the stream
 * back leaves the screen polling. It reconnects by itself instead of leaving that to `EventSource`: the built-in retry
 * gives up for good on an error status (401, 429, a proxy's 502) and cannot add jitter. A stream that goes silent for
 * longer than two heartbeats is treated as dead.
 */
import { LIVE_TOPICS, type LiveTopic, type TopicVersions } from './topics';

export type LiveStatus = 'connecting' | 'live' | 'down';

/** The server's `retry` value; the delay doubles from here while connecting keeps failing. */
export const RECONNECT_MS = 3000;
export const RECONNECT_MAX_MS = 30_000;
/** Up to this much is added to every delay, so a restarted server does not get every screen at once. */
export const RECONNECT_JITTER_MS = 3000;
/** Silence after which the stream is dead: two heartbeats of 15 s, and some slack. */
export const STALE_MS = 40_000;

/** The part of `EventSource` this module uses. */
export interface LiveSource {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  onerror: ((event: never) => void) | null;
  close(): void;
}

export interface LiveOptions {
  topics: readonly LiveTopic[];
  /** The server says the session is gone. */
  onSignedOut: () => void;
  createSource?: (url: string) => LiveSource;
  random?: () => number;
}

export interface LiveConnection {
  start(): void;
  stop(): void;
  status(): LiveStatus;
  /** Told when `status()` changes. */
  onStatus(listener: () => void): () => void;
  /** Told, with the stream's numbers, when the version of one of these topics differs from the last one seen. */
  subscribe(topics: readonly LiveTopic[], listener: (versions: TopicVersions) => void): () => void;
  /** The tab is visible again or the network is back: do not wait for a timer to find out what happened meanwhile. */
  wake(): void;
  /** The network is gone. */
  drop(): void;
}

export function createLiveConnection(options: LiveOptions): LiveConnection {
  const random = options.random ?? Math.random;
  const createSource = options.createSource ?? ((url: string) => new EventSource(url) as LiveSource);
  const url = `/api/v1/live?topics=${options.topics.join(',')}`;

  const statusListeners = new Set<() => void>();
  const topicListeners = new Set<{ topics: readonly LiveTopic[]; listener: (versions: TopicVersions) => void }>();
  /** Kept across reconnects: a topic that did not move while the stream was away is not read again. */
  const seen: TopicVersions = {};

  let status: LiveStatus = 'connecting';
  let source: LiveSource | null = null;
  let reconnect: ReturnType<typeof setTimeout> | null = null;
  let watchdog: ReturnType<typeof setTimeout> | null = null;
  let heardAt = 0;
  let failures = 0;
  let started = false;

  function setStatus(next: LiveStatus): void {
    if (next === status) return;
    status = next;
    for (const listener of [...statusListeners]) listener();
  }

  function heard(): void {
    heardAt = Date.now();
    if (watchdog !== null) clearTimeout(watchdog);
    watchdog = setTimeout(fail, STALE_MS);
  }

  function close(): void {
    if (reconnect !== null) clearTimeout(reconnect);
    if (watchdog !== null) clearTimeout(watchdog);
    reconnect = watchdog = null;
    if (source) {
      source.onerror = null;
      source.close();
      source = null;
    }
  }

  function fail(): void {
    close();
    setStatus('down');
    if (!started) return;
    const delay = Math.min(RECONNECT_MS * 2 ** failures, RECONNECT_MAX_MS) + Math.floor(random() * RECONNECT_JITTER_MS);
    failures++;
    reconnect = setTimeout(connect, delay);
  }

  function connect(): void {
    close();
    if (!started) return;
    let mine: LiveSource;
    try {
      mine = createSource(url);
    } catch {
      return fail(); // A browser without EventSource keeps polling.
    }
    source = mine;
    heard(); // Counts from now, so an attempt that never answers is given up too.
    mine.onerror = () => {
      if (source === mine) fail();
    };
    mine.addEventListener('versions', (event) => {
      if (source !== mine) return;
      let next: TopicVersions;
      try {
        next = JSON.parse(String(event.data)) as TopicVersions;
      } catch {
        return;
      }
      heard();
      failures = 0;
      const changed = LIVE_TOPICS.filter((t) => next[t] !== undefined && next[t] !== seen[t]);
      for (const t of changed) seen[t] = next[t];
      setStatus('live'); // Before the listeners fetch, so their timers are already off.
      for (const s of [...topicListeners]) if (s.topics.some((t) => changed.includes(t))) s.listener({ ...seen });
    });
    mine.addEventListener('ping', () => {
      if (source === mine) heard();
    });
    mine.addEventListener('signed_out', () => {
      if (source !== mine) return;
      started = false;
      close();
      setStatus('down');
      options.onSignedOut();
    });
  }

  return {
    start() {
      if (started) return;
      started = true;
      failures = 0;
      connect();
    },
    stop() {
      started = false;
      close();
      setStatus('connecting');
    },
    status: () => status,
    onStatus(listener) {
      statusListeners.add(listener);
      return () => void statusListeners.delete(listener);
    },
    subscribe(topics, listener) {
      const entry = { topics, listener };
      topicListeners.add(entry);
      return () => void topicListeners.delete(entry);
    },
    wake() {
      if (!started) return;
      // Timers are slowed or stopped while a device sleeps, so look at the clock rather than trust the watchdog.
      if (source && Date.now() - heardAt < STALE_MS && status === 'live') return;
      if (source) setStatus('down');
      connect();
    },
    drop() {
      if (started) fail();
    },
  };
}
