'use client';

import { useCallback, useEffect, useReducer } from 'react';
import { BACK_BUTTON_MS, fullscreenReducer, initialFullscreen } from '@/lib/screens/fullscreen';

type FsDocument = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void> | void };
type FsElement = HTMLElement & { webkitRequestFullscreen?: (options?: FullscreenOptions) => Promise<void> | void };
type KeyboardWithLock = Navigator & { keyboard?: { lock?: (keys: string[]) => Promise<void>; unlock?: () => void } };

const inFullscreen = (): boolean => !!(document.fullscreenElement || (document as FsDocument).webkitFullscreenElement);

/** Full screen for the kitchen display, with the "back to full screen" button after an accidental exit (K18 to K20). */
export function useFullscreen() {
  const [state, dispatch] = useReducer(fullscreenReducer, initialFullscreen);

  useEffect(() => {
    const onChange = () => dispatch({ type: 'changed', inFullscreen: inFullscreen() });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      dispatch({ type: 'exit-requested' });
      if (document.fullscreenElement) {
        try {
          (navigator as KeyboardWithLock).keyboard?.unlock?.();
        } catch {
          // not supported
        }
        void document.exitFullscreen().catch(() => undefined);
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    document.addEventListener('webkitfullscreenchange', onChange);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', onChange);
      document.removeEventListener('webkitfullscreenchange', onChange);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!state.showBack) return;
    const id = setTimeout(() => dispatch({ type: 'back-timeout' }), BACK_BUTTON_MS);
    return () => clearTimeout(id);
  }, [state.showBack]);

  const enter = useCallback(() => {
    dispatch({ type: 'enter-requested' });
    const el = document.documentElement as FsElement;
    const request = el.requestFullscreen ?? el.webkitRequestFullscreen;
    try {
      void Promise.resolve(request?.call(el, { navigationUI: 'hide' })).catch(() => undefined);
    } catch {
      // the browser refused
    }
    try {
      void (navigator as KeyboardWithLock).keyboard?.lock?.(['Escape'])?.catch(() => undefined);
    } catch {
      // not supported
    }
  }, []);

  const exit = useCallback(() => {
    dispatch({ type: 'exit-requested' });
    try {
      (navigator as KeyboardWithLock).keyboard?.unlock?.();
    } catch {
      // not supported
    }
    const doc = document as FsDocument;
    if (inFullscreen()) void Promise.resolve((document.exitFullscreen ?? doc.webkitExitFullscreen)?.call(document)).catch(() => undefined);
  }, []);

  const toggle = useCallback(() => (inFullscreen() ? exit() : enter()), [enter, exit]);

  return { state, enter, exit, toggle };
}
