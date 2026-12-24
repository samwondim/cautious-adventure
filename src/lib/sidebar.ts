/**
 * The sidebar from 900px up (PORT_PLAN.md 18.3.1): pinned open, or collapsed to an icon rail that opens over the page
 * while it is hovered or holds keyboard focus. Free of React, so the cookie and the timing can be tested on their own.
 */

/** The sidebar cookie. Read on the server so the page renders at the right width with no flash. */
export const SIDEBAR_COOKIE = 'origin_sidebar';
/** With no choice saved, the sidebar is open from this width and a rail below it (app/globals.css says the same). */
export const SIDEBAR_WIDE_QUERY = '(min-width: 1280px)';

/** `auto` is "no choice saved": the width of the window decides. */
export type SidebarMode = 'open' | 'collapsed' | 'auto';

export const parseSidebar = (value: string | null | undefined): SidebarMode => (value === 'open' || value === 'collapsed' ? value : 'auto');

/** How long the pointer rests on the rail before it opens, and how long after it has left before it closes. */
export const PEEK_OPEN_MS = 100;
export const PEEK_CLOSE_MS = 200;

export interface SidebarPeek {
  pointerEnter(pointerType: string): void;
  pointerLeave(pointerType: string): void;
  /** Focus moved to something inside; `visible` is `:focus-visible`, so a mouse click does not count. */
  focusIn(visible: boolean): void;
  /** Focus left the sidebar. */
  focusOut(): void;
  /** Close now (Escape, or the sidebar was just collapsed). A new pointer entry or keyboard focus opens it again. */
  close(): void;
  destroy(): void;
}

/**
 * Decides whether the collapsed sidebar is open over the page. Only a mouse hovers: a finger or a pen never opens it,
 * so the first tap on a rail icon goes to its page. It stays open while the pointer or keyboard focus is inside.
 */
export function createSidebarPeek(onChange: (open: boolean) => void): SidebarPeek {
  let open = false;
  let pointer = false;
  let focus = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function cancel(): void {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }
  function set(next: boolean): void {
    if (next === open) return;
    open = next;
    onChange(next);
  }
  function later(ms: number, next: boolean): void {
    cancel();
    timer = setTimeout(() => {
      timer = null;
      set(next);
    }, ms);
  }

  return {
    pointerEnter(pointerType) {
      if (pointerType !== 'mouse') return;
      pointer = true;
      cancel();
      if (!open) later(PEEK_OPEN_MS, true);
    },
    pointerLeave(pointerType) {
      if (pointerType !== 'mouse') return;
      pointer = false;
      cancel();
      if (open && !focus) later(PEEK_CLOSE_MS, false);
    },
    focusIn(visible) {
      focus = visible;
      if (visible) {
        cancel();
        set(true);
      } else if (open && !pointer) {
        later(PEEK_CLOSE_MS, false);
      }
    },
    focusOut() {
      focus = false;
      if (pointer) return;
      cancel();
      set(false);
    },
    close() {
      cancel();
      focus = false;
      set(false);
    },
    destroy: cancel,
  };
}
