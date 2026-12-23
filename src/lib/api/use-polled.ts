'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiResult } from './types';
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
 * Poll an endpoint (PORT_PLAN.md 20.2 G7): same interval as the legacy page, also while the tab is hidden (it
 * keeps the session alive and the alerts coming), and an immediate fetch when it is shown again. `onData` runs with every good answer before the state changes, which is where
 * the screens compare with the previous poll to decide on an alert. `paused` skips ticks, never a manual refresh.
 */
export function usePolled<T extends object>(
  fetcher: () => Promise<ApiResult<T>>,
  intervalMs: number,
  options: { enabled?: boolean; paused?: boolean; onData?: (data: T) => void; onError?: (error: string) => void } = {},
): PolledState<T> {
  const { enabled = true } = options;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef({ fetcher, onData: options.onData, onError: options.onError, paused: options.paused ?? false });
  const poller = useRef<Poller | null>(null);

  useEffect(() => {
    latest.current = { fetcher, onData: options.onData, onError: options.onError, paused: options.paused ?? false };
  });

  useEffect(() => {
    if (!enabled) return;
    const p = createPoller<ApiResult<T>>({
      fetch: () => latest.current.fetcher(),
      intervalMs,
      paused: () => latest.current.paused,
      isVisible: () => document.visibilityState !== 'hidden',
      onResult: (result) => {
        if (result.ok) {
          latest.current.onData?.(result);
          setData(result);
          setError(null);
        } else {
          setError(result.error);
          latest.current.onError?.(result.error);
        }
      },
    });
    poller.current = p;
    const onVisibility = () => p.visibilityChanged();
    document.addEventListener('visibilitychange', onVisibility);
    p.start();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      p.stop();
      poller.current = null;
    };
  }, [enabled, intervalMs]);

  const refresh = useCallback(async () => {
    await poller.current?.refresh();
  }, []);

  return { data, error, refresh };
}
