/**
 * The polling schedule behind `usePolled`, free of React so it can be tested with fake timers (PORT_PLAN.md 20.6).
 * It fetches at once, then every `intervalMs`, hidden tab or not, as the legacy pages did: a cashier screen in the
 * background must keep its session alive (idle sign-out is 5 minutes) and still raise new-order and guest alerts.
 * When the tab is shown again it fetches at once, because browsers slow timers in hidden tabs. A tick never starts
 * while the last fetch is still running or while `paused()` says a save is in flight; a fetch that finishes after
 * `stop()` is ignored. Phase 7 replaces this one object with a server-sent-events source.
 */
export interface PollerOptions<T> {
  fetch: () => Promise<T>;
  onResult: (result: T) => void;
  intervalMs: number;
  /** Skip ticks (not the first fetch or a manual refresh) while true, for example while a tap is being saved. */
  paused?: () => boolean;
  /** Whether the tab is shown; used only to fetch at once when it comes back into view. */
  isVisible?: () => boolean;
}

export interface Poller {
  start(): void;
  stop(): void;
  /** Fetch now, even when paused. Resolves when the fetch has been delivered (or dropped). */
  refresh(): Promise<void>;
  /** Tell the poller the tab was shown or hidden: when shown, it fetches at once and restarts the interval. */
  visibilityChanged(): void;
}

export function createPoller<T>(options: PollerOptions<T>): Poller {
  const visible = options.isVisible ?? (() => true);
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;
  let inFlight: Promise<void> | null = null;
  let generation = 0;

  async function fetchNow(): Promise<void> {
    if (inFlight) return inFlight;
    const mine = generation;
    inFlight = (async () => {
      try {
        const result = await options.fetch();
        if (running && mine === generation) options.onResult(result);
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  function schedule(): void {
    if (timer !== null) clearInterval(timer);
    timer = setInterval(() => {
      if (options.paused?.()) return;
      void fetchNow();
    }, options.intervalMs);
  }

  function unschedule(): void {
    if (timer !== null) clearInterval(timer);
    timer = null;
  }

  return {
    start() {
      if (running) return;
      running = true;
      generation++;
      void fetchNow();
      schedule();
    },
    stop() {
      running = false;
      generation++;
      unschedule();
    },
    refresh: () => fetchNow(),
    visibilityChanged() {
      if (!running || !visible()) return;
      void fetchNow();
      schedule();
    },
  };
}
