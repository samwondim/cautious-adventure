'use client';

import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { reportSessionLost } from '../api/client';
import { createLiveConnection, type LiveConnection, type LiveStatus } from './connection';
import type { LiveTopic } from './topics';

const LiveContext = createContext<LiveConnection | null>(null);

/** One live stream for the tab, opened while the screen is up, hidden tab or not (decision D2). */
export function LiveProvider({ topics, children }: { topics: readonly LiveTopic[]; children: ReactNode }) {
  const [connection] = useState(() => createLiveConnection({ topics, onSignedOut: reportSessionLost }));

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') connection.wake();
    };
    const onOnline = () => connection.wake();
    const onOffline = () => connection.drop();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    connection.start();
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      connection.stop();
    };
  }, [connection]);

  return <LiveContext.Provider value={connection}>{children}</LiveContext.Provider>;
}

/** The tab's connection, or null on a screen without one. */
export function useLive(): LiveConnection | null {
  return useContext(LiveContext);
}

export function useLiveStatus(): LiveStatus {
  const connection = useLive();
  const subscribe = useCallback((changed: () => void) => connection?.onStatus(changed) ?? (() => undefined), [connection]);
  return useSyncExternalStore(
    subscribe,
    () => connection?.status() ?? 'connecting',
    () => 'connecting',
  );
}
