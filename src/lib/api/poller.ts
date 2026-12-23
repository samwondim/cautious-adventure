/**
 * The polling schedule behind `usePolled`, free of React so it can be tested with fake timers (PORT_PLAN.md 20.6).
 * It fetches at once, then every `intervalMs`; it stops while the tab is hidden and fetches again the moment the tab is
 * shown; a tick never starts while the last fetch is still running or while `paused()` says a save is in flight; a
 * fetch that finishes after `stop()` is ignored. Phase 7 replaces this one object with a server-sent-events source.
 */
export interface PollerOptions<T> {
  fetch: () => Promise<T>;
  onResult: (result: T) => void;
  intervalMs: number;
  /** Skip ticks (not the first fetch or a manual refresh) while true, for example while a tap is being saved. */
  paused?: () => boolean;
  isVisible?: () => boolean;
}

export interface Poller {
  start(): void;
  stop(): void;
  /** Fetch now, even when paused. Resolves when the fetch has been delivered (or dropped). */
  refresh(): Promise<void>;
  /** Tell the poller the tab was shown or hidden. */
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
      if (!visible() || options.paused?.()) return;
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
      if (visible()) {
        void fetchNow();
        schedule();
      }
    },
    stop() {
      running = false;
      generation++;
      unschedule();
    },
    refresh: () => fetchNow(),
    visibilityChanged() {
      if (!running) return;
      if (visible()) {
        void fetchNow();
        schedule();
      } else {
        unschedule();
      }
    },
  };
}
