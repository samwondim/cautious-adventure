import { describe, expect, it, vi } from 'vitest';
import { CHIME, CHIME_PEAK_GAIN, createAlertSound, type AudioContextLike } from '../../../src/lib/screens/alert-sound';

function fakeContext(state = 'running') {
  const oscillators: { frequency: { value: number }; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }[] = [];
  const ctx = {
    currentTime: 10,
    destination: { dest: true },
    state,
    resume: vi.fn(async () => undefined),
    createOscillator: vi.fn(() => {
      const osc = { type: '', frequency: { value: 0 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
      oscillators.push(osc);
      return osc;
    }),
    createGain: vi.fn(() => ({ gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() })),
  };
  return { ctx: ctx as unknown as AudioContextLike & typeof ctx, oscillators };
}

describe('the alert chime', () => {
  it('plays nothing until the person has tapped the activate button', () => {
    const { ctx, oscillators } = fakeContext();
    const sound = createAlertSound(() => ctx);
    expect(sound.enabled).toBe(false);
    expect(sound.play()).toBe(false);
    expect(oscillators).toHaveLength(0);
    expect(ctx.resume).not.toHaveBeenCalled();
  });

  it('enabling creates and resumes the audio context once, then plays the two notes at their times', () => {
    const { ctx, oscillators } = fakeContext();
    const make = vi.fn(() => ctx);
    const sound = createAlertSound(make);
    sound.enable();
    sound.enable();
    expect(make).toHaveBeenCalledTimes(1);
    expect(ctx.resume).toHaveBeenCalled();
    expect(sound.enabled).toBe(true);
    expect(sound.play()).toBe(true);
    expect(oscillators.map((o) => o.frequency.value)).toEqual(CHIME.map((n) => n.frequency));
    expect(oscillators.map((o) => o.start.mock.calls[0]![0])).toEqual(CHIME.map((n) => 10 + n.start));
    expect(CHIME_PEAK_GAIN).toBeLessThan(0.5);
  });

  it('wakes a context the browser suspended', () => {
    const { ctx } = fakeContext('suspended');
    const sound = createAlertSound(() => ctx);
    sound.enable();
    ctx.resume.mockClear();
    sound.play();
    expect(ctx.resume).toHaveBeenCalled();
  });

  it('stays silent, without throwing, when the browser has no Web Audio or refuses to make a context', () => {
    const none = createAlertSound(() => null);
    none.enable();
    expect(none.enabled).toBe(false);
    expect(none.play()).toBe(false);
    const broken = createAlertSound(() => {
      throw new Error('no audio');
    });
    expect(() => broken.enable()).not.toThrow();
    expect(broken.play()).toBe(false);
  });

  it('uses no file and no host', async () => {
    const { readFileSync } = await import('node:fs');
    const src = readFileSync('src/lib/screens/alert-sound.ts', 'utf8');
    expect(src).not.toMatch(/https?:\/\//);
    expect(src).not.toMatch(/new Audio\(/);
  });
});
