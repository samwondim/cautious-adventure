'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { notify } from '@/components/origin/notify';
import { onSessionLost } from '@/lib/api/client';
import type { ApiResult } from '@/lib/api/types';
import type { ActionResult } from '@/lib/action-result';
import { failureMessage } from '@/lib/error-messages';
import { browserAudioContext, createAlertSound, type AlertSound } from '@/lib/screens/alert-sound';

/** A clock that ticks every `intervalMs`. `bump` refreshes it at once. */
export function useNow(intervalMs = 1000): [number, () => void] {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  const bump = useCallback(() => setNow(Date.now()), []);
  return [now, bump];
}

/** When the server says the session is gone: say so, then go to the sign-in page and come back here (G2). */
export function useSessionGuard(returnTo: string): void {
  const router = useRouter();
  useEffect(() => {
    onSessionLost(() => {
      notify.error('Your session expired. Sign in again.');
      window.setTimeout(() => router.replace(`/login?next=${encodeURIComponent(returnTo)}`), 1500);
    });
    return () => onSessionLost(null);
  }, [returnTo, router]);
}

export interface SoundControl {
  enabled: boolean;
  ringing: boolean;
  enable: () => void;
  ring: () => void;
}

/** The activate-sound button and the chime. Nothing plays before `enable` has run from a tap (G4, G5). */
export function useAlertSound(): SoundControl {
  const sound = useRef<AlertSound | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [ringing, setRinging] = useState(false);
  const get = () => (sound.current ??= createAlertSound(browserAudioContext));

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const enable = useCallback(() => {
    const s = get();
    s.enable();
    setEnabled(s.enabled);
  }, []);
  const ring = useCallback(() => {
    if (!get().play()) return;
    setRinging(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setRinging(false), 1500);
  }, []);
  return { enabled, ringing, enable, ring };
}

/** An `/api/v1` answer as the `ActionResult` the shared dialogs expect, with the plain message for a refusal. */
export function toActionResult<T extends object>(result: ApiResult<T>, override?: (code: string) => string | undefined): ActionResult {
  if (result.ok) return { ok: true };
  return { ok: false, error: result.error, message: override?.(result.error) ?? failureMessage(result) };
}
