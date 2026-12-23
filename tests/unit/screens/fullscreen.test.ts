import { describe, expect, it } from 'vitest';
import { fullscreenReducer, initialFullscreen, type FullscreenEvent } from '../../../src/lib/screens/fullscreen';

const run = (events: FullscreenEvent[]) => events.reduce(fullscreenReducer, initialFullscreen);

describe('fullscreen state of the kitchen screen', () => {
  it('entering full screen hides the back button', () => {
    expect(run([{ type: 'enter-requested' }, { type: 'changed', inFullscreen: true }])).toEqual({ inFullscreen: true, intentionalExit: false, showBack: false });
  });

  it('leaving by accident (a swipe) shows the back button', () => {
    expect(run([{ type: 'changed', inFullscreen: true }, { type: 'changed', inFullscreen: false }]).showBack).toBe(true);
  });

  it('leaving on purpose (exit button or Escape) shows nothing, and the next accident still shows it', () => {
    const left = run([{ type: 'changed', inFullscreen: true }, { type: 'exit-requested' }, { type: 'changed', inFullscreen: false }]);
    expect(left).toEqual({ inFullscreen: false, intentionalExit: false, showBack: false });
    expect(fullscreenReducer(fullscreenReducer(left, { type: 'changed', inFullscreen: true }), { type: 'changed', inFullscreen: false }).showBack).toBe(true);
  });

  it('the back button goes after its timeout, or when the person asks for full screen again', () => {
    const shown = run([{ type: 'changed', inFullscreen: true }, { type: 'changed', inFullscreen: false }]);
    expect(fullscreenReducer(shown, { type: 'back-timeout' }).showBack).toBe(false);
    expect(fullscreenReducer(shown, { type: 'enter-requested' }).showBack).toBe(false);
  });
});
