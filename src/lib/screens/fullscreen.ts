/**
 * The full screen state of the kitchen display (PORT_PLAN.md 20.3 K18 to K20). The screen can leave full screen by
 * accident (a swipe on a tablet): then a "back to full screen" button shows for 15 seconds. Leaving on purpose (the
 * exit button, Escape) does not.
 */
export const BACK_BUTTON_MS = 15_000;

export interface FullscreenState {
  inFullscreen: boolean;
  /** The next change out of full screen was asked for by the person. */
  intentionalExit: boolean;
  showBack: boolean;
}

export type FullscreenEvent = { type: 'exit-requested' } | { type: 'enter-requested' } | { type: 'changed'; inFullscreen: boolean } | { type: 'back-timeout' };

export const initialFullscreen: FullscreenState = { inFullscreen: false, intentionalExit: false, showBack: false };

export function fullscreenReducer(state: FullscreenState, event: FullscreenEvent): FullscreenState {
  switch (event.type) {
    case 'exit-requested':
      return { ...state, intentionalExit: true };
    case 'enter-requested':
      return { ...state, showBack: false };
    case 'back-timeout':
      return { ...state, showBack: false };
    case 'changed':
      if (event.inFullscreen) return { inFullscreen: true, intentionalExit: false, showBack: false };
      return { inFullscreen: false, intentionalExit: false, showBack: !state.intentionalExit };
  }
}
