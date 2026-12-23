'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiResult } from './types';
import { createVersionGate } from '../live/gate';
import { useLive } from '../live/provider';
import type { LiveTopic } from '../live/topics';
import { createPoller, type Poller } from './poller';

export interface PolledState<T> {
  /** The last good answer, or null before the first one. A failed poll keeps the last good data. */
  data: T | null;
  /** The error code of the last poll when it failed; null after a good one. */
  error: string | null;
  /** Fetch now and wait for it. */
  refresh: () => Promise<void>;
}

/**
 * Keep an endpoint's answer current (PORT_PLAN.md 20.2 G7 and 22.2). With `topics` and a `LiveProvider` above, it
 * fetches when the server says one of those topics changed and never on a timer. Without them, or while the stream is
 * not up, it polls: same interval as the legacy page, also while the tab is hidden (it keeps the session alive and the
 * alerts coming). `onData` runs with every good answer before the state changes, which is where the screens compare
 * with the previous answer to decide on an alert. `paused` holds back ticks and changes, never a manual refresh.
 *
 * A read that answers its `versions` is read again only when the stream reports newer numbers (23.8), so opening a
 * screen reads each endpoint once, not again on the stream's first event.
 */
export function usePolled<T extends object>(
  fetcher: () => Promise<ApiResult<T>>,
  intervalMs: number,
  options: { topics?: readonly LiveTopic[]; enabled?: boolean; paused?: boolean; onData?: (data: T) => void; onError?: (error: string) => void } = {},
): PolledState<T> {
  const { enabled = true } = options;
  const topics = options.topics?.join(',') ?? '';
  const live = useLive();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ fetcher, onData: options.onData, onError: options.onError, paused: options.paused ?? false });
  const poller = useRef<Poller | null>(null);

  useEffect(() => {
    latest.current = { fetcher, onData: options.onData, onError: options.onError, paused: options.paused ?? false };
    poller.current?.resume();
  });

  useEffect(() => {
    if (!enabled) return;
    const followed = topics ? (topics.split(',') as LiveTopic[]) : [];
    const gate = createVersionGate(followed);
    const p = createPoller<ApiResult<T>>({
      fetch: () => latest.current.fetcher(),
      intervalMs,
      paused: () => latest.current.paused,
      isVisible: () => document.visibilityState !== 'hidden',
      failed: (result) => !result.ok,
      onResult: (result) => {
        if (result.ok) {
          latest.current.onData?.(result);
          setData(result);
          setError(null);
          // The stream already said there is newer data than this answer saw: read again, after this one.
          if (live && followed.length && gate.read((result as { versions?: unknown }).versions)) p.notify();
        } else {
          setError(result.error);
          latest.current.onError?.(result.error);
        }
      },
    });
    poller.current = p;
    const onVisibility = () => p.visibilityChanged();
    document.addEventListener('visibilitychange', onVisibility);
    const off: (() => void)[] = [];
    if (live && topics) {
      const follow = () => p.setLive(live.status() === 'live');
      follow();
      off.push(
        live.onStatus(follow),
        live.subscribe(followed, (versions) => {
          if (gate.event(versions)) p.notify();
        }),
      );
    }
    p.start();
    return () => {
      for (const unsubscribe of off) unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      p.stop();
      poller.current = null;
    };
  }, [enabled, intervalMs, live, topics]);

  const refresh = useCallback(async () => {
    await poller.current?.refresh();
  }, []);

  return { data, error, refresh };
}
