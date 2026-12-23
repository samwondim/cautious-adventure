/**
 * The screen's "still here" (PORT_PLAN.md 22.6): a small `POST live/ping` about once a minute, hidden tab or not, while
 * the cashier or kitchen screen is up. While the live stream is up a quiet screen sends no other request, and the
 * stream's heartbeat does not count as activity, so this ping is what keeps an open screen signed in. A phone that
 * leaves the Wi-Fi stops pinging and is signed out at the idle limit, however long its dead connection lingers.
 *
 * The ping answers the idle limit of the role; the next ping comes after a quarter of it, at most a minute and at least
 * five seconds, so a short limit set by an admin still holds. A lost session is reported by the api client.
 */
import { apiPost } from '../api/client';

export const PING_MAX_MS = 60_000;
export const PING_MIN_MS = 5000;

export interface KeepAliveOptions {
  ping?: () => Promise<{ ok: boolean; idle_seconds?: unknown }>;
}

export interface KeepAlive {
  start(): void;
  stop(): void;
  /** The tab is visible again or the network is back: ping now if a ping is due, since timers stall while a device sleeps. */
  wake(): void;
}

/** The delay between pings for an idle limit in seconds. */
export function pingInterval(idleSeconds: number): number {
  return Math.min(PING_MAX_MS, Math.max(PING_MIN_MS, Math.floor((idleSeconds * 1000) / 4)));
}

export function createKeepAlive(options: KeepAliveOptions = {}): KeepAlive {
  const ping = options.ping ?? (() => apiPost<{ idle_seconds?: unknown }>('live/ping'));
  let interval = PING_MAX_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastAt = 0;
  let inFlight = false;
  let started = false;

  function schedule(delay: number): void {
    if (timer !== null) clearTimeout(timer);
    timer = started ? setTimeout(run, delay) : null;
  }

  async function run(): Promise<void> {
    // A ping on wake replaces the one that was scheduled.
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (!started || inFlight) return;
    inFlight = true;
    lastAt = Date.now();
    try {
      const result = await ping();
      const idle = result.ok ? result.idle_seconds : undefined;
      if (typeof idle === 'number' && Number.isFinite(idle) && idle > 0) interval = pingInterval(idle);
    } catch {
      // The api client never throws; a test double might. The next ping tries again.
    } finally {
      inFlight = false;
    }
    schedule(interval);
  }

  return {
    start() {
      if (started) return;
      started = true;
      // The page's own first requests have just refreshed the session.
      lastAt = Date.now();
      schedule(interval);
    },
    stop() {
      started = false;
      schedule(0);
    },
    wake() {
      if (!started || inFlight) return;
      if (Date.now() - lastAt >= interval) void run();
    },
  };
}
