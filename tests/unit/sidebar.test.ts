/** The collapsed sidebar (PORT_PLAN.md 18.3.1 and section 27): the saved choice, and when it opens over the page. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSidebarPeek, parseSidebar, PEEK_CLOSE_MS, PEEK_OPEN_MS, type SidebarPeek } from '../../src/lib/sidebar';

describe('the saved choice', () => {
  it('reads open and collapsed; anything else leaves it to the width', () => {
    expect(parseSidebar('open')).toBe('open');
    expect(parseSidebar('collapsed')).toBe('collapsed');
    for (const value of [undefined, null, '', 'auto', 'OPEN', 'true', 'closed']) expect(parseSidebar(value), String(value)).toBe('auto');
  });
});

describe('opening over the page', () => {
  let changes: boolean[];
  let peek: SidebarPeek;
  const open = () => changes.at(-1) ?? false;
  const wait = (ms: number) => vi.advanceTimersByTime(ms);

  beforeEach(() => {
    vi.useFakeTimers();
    changes = [];
    peek = createSidebarPeek((next) => changes.push(next));
  });
  afterEach(() => vi.useRealTimers());

  const openByMouse = () => {
    peek.pointerEnter('mouse');
    wait(PEEK_OPEN_MS);
  };

  it('waits for the pointer to rest before opening', () => {
    peek.pointerEnter('mouse');
    wait(PEEK_OPEN_MS - 1);
    expect(open()).toBe(false);
    wait(1);
    expect(open()).toBe(true);
  });

  it('does not flicker when the pointer only crosses it', () => {
    peek.pointerEnter('mouse');
    wait(PEEK_OPEN_MS - 1);
    peek.pointerLeave('mouse');
    wait(1000);
    expect(changes).toEqual([]);
  });

  it('closes shortly after the pointer leaves, and stays open if it comes back first', () => {
    openByMouse();
    peek.pointerLeave('mouse');
    wait(PEEK_CLOSE_MS - 1);
    peek.pointerEnter('mouse');
    wait(1000);
    expect(changes).toEqual([true]);
    peek.pointerLeave('mouse');
    wait(PEEK_CLOSE_MS);
    expect(changes).toEqual([true, false]);
  });

  it.each(['touch', 'pen'])('never opens for %s', (type) => {
    peek.pointerEnter(type);
    peek.focusIn(false); // a tap focuses the link without :focus-visible
    wait(1000);
    peek.pointerLeave(type);
    expect(changes).toEqual([]);
  });

  it('opens at once for keyboard focus, and closes when focus leaves', () => {
    peek.focusIn(true);
    expect(open()).toBe(true);
    peek.focusOut();
    expect(open()).toBe(false);
  });

  it('is not opened, or held open, by the focus a mouse click leaves', () => {
    peek.focusIn(false);
    wait(1000);
    expect(changes).toEqual([]);
    openByMouse();
    peek.focusIn(false);
    peek.pointerLeave('mouse');
    wait(PEEK_CLOSE_MS);
    expect(open()).toBe(false);
  });

  it('stays open while either the pointer or keyboard focus is inside', () => {
    openByMouse();
    peek.focusIn(true);
    peek.pointerLeave('mouse');
    wait(1000);
    expect(open()).toBe(true);
    peek.pointerEnter('mouse');
    peek.focusOut();
    wait(1000);
    expect(open()).toBe(true);
    peek.pointerLeave('mouse');
    wait(PEEK_CLOSE_MS);
    expect(open()).toBe(false);
  });

  it('closes on Escape and does not reopen until the pointer comes in again or focus moves', () => {
    openByMouse();
    peek.focusIn(true);
    peek.close();
    expect(open()).toBe(false);
    wait(1000);
    peek.pointerLeave('mouse');
    wait(1000);
    expect(changes).toEqual([true, false]);
    openByMouse();
    expect(open()).toBe(true);
    peek.close();
    peek.focusIn(true);
    expect(open()).toBe(true);
  });

  it('drops a pending open when it is closed or destroyed', () => {
    peek.pointerEnter('mouse');
    peek.close();
    peek.pointerEnter('mouse');
    peek.destroy();
    wait(1000);
    expect(changes).toEqual([]);
  });
});
