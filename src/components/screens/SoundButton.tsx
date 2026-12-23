'use client';

import { Check, Volume2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { SoundControl } from './hooks';

/** "Activate sound": the tap that lets the browser play the chime (G4). It rings (pulses) while the chime plays. */
export function SoundButton({ sound, label, activeLabel }: { sound: SoundControl; label: string; activeLabel: string }) {
  return (
    <Button
      type="button"
      variant={sound.enabled ? 'outline' : 'default'}
      className={cn('min-h-11', sound.ringing && 'animate-pulse')}
      aria-pressed={sound.enabled}
      onClick={sound.enable}
    >
      {sound.enabled ? <Check aria-hidden /> : <Volume2 aria-hidden />}
      {sound.enabled ? activeLabel : label}
    </Button>
  );
}
