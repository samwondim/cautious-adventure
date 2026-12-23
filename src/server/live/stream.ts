/**
 * One server-sent event stream (PORT_PLAN.md 22.2). It carries version numbers only, never data: the screen refetches
 * through the guarded reads it already uses.
 *
 *   retry: 3000
 *   event: versions     data: {"orders":12,"menu":3}    at once, then on every change of a subscribed topic
 *   : heartbeat         (with `event: ping`)            every 15 s
 *   event: signed_out                                    the session is gone; the stream closes
 *
 * The heartbeat also goes out as a `ping` event because a comment is invisible to `EventSource`, and the screen needs
 * to notice a dead link. Each heartbeat and each change of the staff table checks the session again, without counting
 * that as activity: the screen's own `POST live/ping` keeps it signed in (PORT_PLAN.md 22.6). A heartbeat written into
 * a dead connection still succeeds until the server's TCP gives up, so it must not prove the screen is there.
 */
import type { StaffRole } from '../../db/schema';
import { LIVE_TOPICS, type LiveTopic, type TopicVersions } from '../../lib/live/topics';
import { authenticateToken } from '../auth/sessions';
import type { AppContext } from '../context';
import { getHub } from './hub';
import type { Versions } from './watcher';

export const HEARTBEAT_MS = 15_000;
export const RETRY_MS = 3000;

const KITCHEN_TOPICS: readonly LiveTopic[] = ['orders', 'menu', 'staff'];

/** The requested topics this role may follow; all of its topics when none are requested. */
export function allowedTopics(role: StaffRole, requested: string | null): LiveTopic[] {
  const mine = role === 'kitchen' ? KITCHEN_TOPICS : LIVE_TOPICS;
  if (requested === null) return [...mine];
  const wanted = new Set(requested.split(','));
  return mine.filter((t) => wanted.has(t));
}

export interface LiveStreamOptions {
  app: AppContext;
  /** The session cookie value, checked again while the stream is open. */
  token: string;
  sessionId: string;
  role: StaffRole;
  topics: readonly LiveTopic[];
  /** Aborted when the client goes away. */
  signal: AbortSignal;
}

/** The stream, or null when the session or the process already has as many as it may. */
export function openLiveStream({ app, token, sessionId, role, topics, signal }: LiveStreamOptions): ReadableStream<Uint8Array> | null {
  const hub = getHub(app);
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let heartbeat: ReturnType<typeof setInterval> | null = null;
  let unsubscribe: (() => void) | null = null;
  let closed = false;

  function close(): void {
    if (closed) return;
    closed = true;
    if (heartbeat !== null) clearInterval(heartbeat);
    unsubscribe?.();
    signal.removeEventListener('abort', close);
    slot?.release();
    try {
      controller?.close();
    } catch {
      // Already cancelled by the reader.
    }
  }

  const slot = hub.open(sessionId, close);
  if (!slot) return null;

  function send(text: string): void {
    if (closed) return;
    try {
      controller!.enqueue(encoder.encode(text));
    } catch {
      close();
    }
  }

  const event = (name: string, data: object): string => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  const versionsEvent = (all: Versions): string => event('versions', Object.fromEntries(topics.map((t) => [t, all[t]])) satisfies TopicVersions);

  /** False when the stream was closed because the session no longer allows it. */
  function stillSignedIn(): boolean {
    let session;
    try {
      session = authenticateToken(app, token, { refresh: false });
    } catch (err) {
      // A busy database must not sign the screen out; the next check decides.
      console.error('live session check failed:', err instanceof Error ? err.message : 'unknown error');
      return true;
    }
    if (!session) {
      send(event('signed_out', {}));
      close();
      return false;
    }
    if (session.staff.role !== role) {
      close(); // The screen reconnects and gets the topics of the new role.
      return false;
    }
    return true;
  }

  return new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
      if (signal.aborted) return close();
      signal.addEventListener('abort', close, { once: true });
      try {
        const subscription = hub.watcher.subscribe((changed, versions) => {
          if (changed.has('staff') && !stillSignedIn()) return;
          if (topics.some((t) => changed.has(t))) send(versionsEvent(versions));
        });
        unsubscribe = subscription.unsubscribe;
        send(`retry: ${RETRY_MS}\n\n${versionsEvent(subscription.versions)}`);
      } catch (err) {
        close();
        throw err;
      }
      heartbeat = setInterval(() => {
        if (stillSignedIn()) send(`: heartbeat\n\n${event('ping', {})}`);
      }, HEARTBEAT_MS);
    },
    cancel: close,
  });
}
