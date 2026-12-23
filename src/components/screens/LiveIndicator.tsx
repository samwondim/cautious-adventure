'use client';

import { StatusBadge } from '@/components/origin/StatusBadge';
import type { LiveStatus } from '@/lib/live/connection';
import { useLiveStatus } from '@/lib/live/provider';

const LABEL: Record<LiveStatus, [status: 'ok' | 'warn' | 'neutral', word: string]> = {
  live: ['ok', 'Live'],
  connecting: ['neutral', 'Connecting'],
  down: ['warn', 'Reconnecting'],
};

/**
 * Whether changes arrive by themselves, or the screen is polling while it gets the stream back (PORT_PLAN.md 22.2).
 * `onlyWhenNotLive` is for the kitchen screen, which stays clean while all is well.
 */
export function LiveIndicator({ onlyWhenNotLive = false }: { onlyWhenNotLive?: boolean }) {
  const current = useLiveStatus();
  const [status, word] = LABEL[current];
  return (
    <span role="status">
      {(!onlyWhenNotLive || current === 'down') && <StatusBadge status={status}>{word}</StatusBadge>}
    </span>
  );
}
