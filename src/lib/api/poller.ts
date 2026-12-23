/**
 * The schedule behind `usePolled`, free of React so it can be tested with fake timers (PORT_PLAN.md 20.6 and 22.2).
 *
 * It fetches at once. Then it has two modes:
 *
 * - **Polling** (the start, and whenever the live stream is down): every `intervalMs`, hidden tab or not, as the legacy
 *   pages did, so a cashier screen in the background keeps its session alive and still raises its alerts.
 * - **Live** (`setLive(true)`): no timer at all. `notify()` fetches when the server says the data changed, and a failed
 *   fetch is tried again after `intervalMs` until one works.
 *
 * When the tab is shown again it fetches at once, because browsers slow timers in hidden tabs. Two fetches never run
 * at once: a tick is skipped, while `refresh()` and `notify()` run one more after the running one, because that one
 * may have read the data before the change. A fetch that finishes after `stop()` is ignored.
 */
export interface PollerOptions<T> {
  fetch: () => Promise<T>;
  onResult: (result: T) => void;
  intervalMs: number;
  /** Skip ticks and hold changes (not the first fetch or a manual refresh) while true, for example during a save. */
  paused?: () => boolean;
  /** Whether the tab is shown; used only to fetch at once when it comes back into view. */
  isVisible?: () => boolean;
  /** Whether an answer is a failure, which live mode has to retry itself. */
  failed?: (result: T) => boolean;
}

export interface Poller {
  start(): void;
  stop(): void;
  /** Fetch now, even when paused. Resolves when a fetch started after this call has been delivered (or dropped). */
  refresh(): Promise<void>;
  /** The data changed on the server: fetch, or remember to when the pause ends. */
  notify(): void;
  /** The pause may be over: fetch if a change was held back. */
  resume(): void;
  /** Stop or restart the timer as the live stream comes and goes. */
  setLive(live: boolean): void;
  /** Tell the poller the tab was shown or hidden: when shown, it fetches at once and restarts the interval. */
  visibilityChanged(): void;
}

export function createPoller<T>(options: PollerOptions<T>): Poller {
  const visible = options.isVisible ?? (() => true);
  let timer: ReturnType<typeof setInterval> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let running = false;
  let live = false;
  let held = false;
  let inFlight: Promise<void> | null = null;
  let queued: Promise<void> | null = null;
  let generation = 0;

  function fetchNow(): Promise<void> {
    if (inFlight) return inFlight;
    const mine = generation;
    inFlight = (async () => {
      try {
        const result = await options.fetch();
        if (!running || mine !== generation) return;
        options.onResult(result);
        if (live && options.failed?.(result)) retryLater();
        else cancelRetry();
      } finally {
        inFlight = null;
      }
    })();
    return inFlight;
  }

  /** A fetch that starts after this call. */
  function fetchFresh(): Promise<void> {
    if (!inFlight) return fetchNow();
    const mine = generation;
    const next = () => {
      queued = null;
      return mine === generation ? fetchNow() : undefined;
    };
    queued ??= inFlight.then(next, next);
    return queued;
  }

  function notify(): void {
    if (!running) return;
    if (options.paused?.()) held = true;
    else void fetchFresh();
  }

  function retryLater(): void {
    retry ??= setTimeout(() => {
      retry = null;
      notify();
    }, options.intervalMs);
  }

  function cancelRetry(): void {
    if (retry !== null) clearTimeout(retry);
    retry = null;
  }

  function schedule(): void {
    unschedule();
    if (live) return;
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
      held = false;
      generation++;
      unschedule();
      cancelRetry();
    },
    refresh() {
      held = false;
      return fetchFresh();
    },
    notify,
    resume() {
      if (!running || !held || options.paused?.()) return;
      held = false;
      void fetchFresh();
    },
    setLive(next) {
      if (next === live) return;
      live = next;
      if (!running) return;
      cancelRetry();
      schedule();
    },
    visibilityChanged() {
      if (!running || !visible()) return;
      void fetchNow();
      schedule();
    },
  };
}
