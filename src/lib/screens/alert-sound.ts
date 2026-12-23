/**
 * The alert chime of the cashier and kitchen screens (PORT_PLAN.md 20.2 G4, G5). It is made with the Web Audio API:
 * no file and no third party (the legacy pages hotlinked a sound from assets.mixkit.co). Browsers only allow sound
 * after a tap, so nothing plays until `enable()` has run from the "Activate notifications" button.
 */
export interface ChimeNote {
  frequency: number;
  /** Seconds after the chime starts. */
  start: number;
  duration: number;
}

/** Two rising notes, a perfect fourth apart: short enough for a busy kitchen, distinct from speech. */
export const CHIME: readonly ChimeNote[] = [
  { frequency: 880, start: 0, duration: 0.2 },
  { frequency: 1174.66, start: 0.18, duration: 0.42 },
];

export const CHIME_PEAK_GAIN = 0.22;

/** The slice of `AudioContext` the chime uses, so a test can pass a fake. */
export interface AudioContextLike {
  readonly currentTime: number;
  readonly destination: unknown;
  readonly state: string;
  resume(): Promise<void>;
  createOscillator(): {
    type: string;
    frequency: { value: number };
    connect(node: unknown): void;
    start(at: number): void;
    stop(at: number): void;
  };
  createGain(): {
    gain: { setValueAtTime(v: number, t: number): void; linearRampToValueAtTime(v: number, t: number): void; exponentialRampToValueAtTime(v: number, t: number): void };
    connect(node: unknown): void;
  };
}

export interface AlertSound {
  /** Call from a tap. Creates and resumes the audio context. */
  enable(): void;
  readonly enabled: boolean;
  /** Play the chime. Returns false (and plays nothing) when sound was never enabled or the browser has no Web Audio. */
  play(): boolean;
}

export function createAlertSound(makeContext: () => AudioContextLike | null): AlertSound {
  let ctx: AudioContextLike | null = null;
  let enabled = false;
  return {
    enable() {
      if (!ctx) {
        try {
          ctx = makeContext();
        } catch {
          ctx = null;
        }
      }
      if (!ctx) return;
      enabled = true;
      void ctx.resume().catch(() => undefined);
    },
    get enabled() {
      return enabled;
    },
    play() {
      if (!enabled || !ctx) return false;
      if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
      const t0 = ctx.currentTime;
      for (const note of CHIME) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = note.frequency;
        const from = t0 + note.start;
        const to = from + note.duration;
        gain.gain.setValueAtTime(0.0001, from);
        gain.gain.linearRampToValueAtTime(CHIME_PEAK_GAIN, from + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, to);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(from);
        osc.stop(to + 0.02);
      }
      return true;
    },
  };
}

/** The real thing, in a browser. */
export function browserAudioContext(): AudioContextLike | null {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  return Ctor ? (new Ctor() as unknown as AudioContextLike) : null;
}
