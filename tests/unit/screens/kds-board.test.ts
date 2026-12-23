import { describe, expect, it } from 'vitest';
import type { ApiKdsOrder } from '../../../src/lib/api/types';
import { FLASH_MS, elapsedSince, findNewTickets, fmtAgo, fmtTimer, lateness, makeFlash, openCount, pruneFlashes, readyErrorMessage, textOn, visibleTickets } from '../../../src/lib/screens/kds-board';

const order = (id: number, status: 'pending' | 'ready' = 'pending'): ApiKdsOrder => ({
  id,
  table_no: String(id),
  created_at: '2026-12-21T08:00:00.000Z',
  age_seconds: 30,
  waiter_name: null,
  items: [{ id: id * 10, item_name: 'Rice', quantity: 1, kds_status: status, kds_color: null, wait_seconds: 5 }],
});

describe('textOn', () => {
  it('picks black on light colours and white on dark ones, at the legacy threshold', () => {
    expect(textOn('#ffffff')).toBe('#111');
    expect(textOn('#ffc107')).toBe('#111');
    expect(textOn('#000000')).toBe('#fff');
    expect(textOn('#4a4a4a')).toBe('#fff');
    expect(textOn('#969696')).toBe('#fff'); // luminance exactly 150 is not above the threshold
    expect(textOn('#979797')).toBe('#111');
  });

  it('is white for anything that is not a six digit colour', () => {
    expect(textOn(null)).toBe('#fff');
    expect(textOn('red')).toBe('#fff');
    expect(textOn('#fff')).toBe('#fff');
    expect(textOn('ff0000')).toBe('#fff'); // red luminance 76: dark, and the # is optional
    expect(textOn('#00ff00')).toBe('#fff'); // luminance 149.7
  });
});

describe('timers', () => {
  it('fmtTimer is m:ss under an hour, h:mm:ss past it, and never negative', () => {
    expect(fmtTimer(0)).toBe('0:00');
    expect(fmtTimer(65.9)).toBe('1:05');
    expect(fmtTimer(3599)).toBe('59:59');
    expect(fmtTimer(3600)).toBe('1:00:00');
    expect(fmtTimer(3725)).toBe('1:02:05');
    expect(fmtTimer(438_252)).toBe('121:44:12');
    expect(fmtTimer(-4)).toBe('0:00');
  });

  it('fmtAgo reads just now, minutes, then hours and minutes', () => {
    expect(fmtAgo(59)).toBe('just now');
    expect(fmtAgo(60)).toBe('1 min ago');
    expect(fmtAgo(3599)).toBe('59 min ago');
    expect(fmtAgo(3600 + 20 * 60)).toBe('1 h 20 min ago');
  });

  it('a ticket turns late at 10 minutes and very late at 20', () => {
    expect(lateness(599)).toBe('normal');
    expect(lateness(600)).toBe('late');
    expect(lateness(1199)).toBe('late');
    expect(lateness(1200)).toBe('very-late');
  });

  it('elapsedSince adds the time since the answer arrived, and ignores a clock that went back', () => {
    expect(elapsedSince(30, 1000, 6000)).toBe(35);
    expect(elapsedSince(30, 6000, 1000)).toBe(30);
  });
});

describe('tickets and the completed flash', () => {
  it('a finished order stays for 3.5 seconds as a flash with every item ready, then goes', () => {
    const flash = makeFlash(order(7), 1000, 5000);
    expect(flash.until).toBe(5000 + FLASH_MS);
    expect(flash.order.items.every((i) => i.kds_status === 'ready')).toBe(true);
    const flashes = { 7: flash };
    const during = visibleTickets([order(8)], 5000, flashes, 5000 + FLASH_MS - 1);
    expect(during.map((t) => [t.order.id, t.flash])).toEqual([[7, true], [8, false]]);
    expect(openCount(during)).toBe(1);
    expect(visibleTickets([order(8)], 5000, flashes, 5000 + FLASH_MS).map((t) => t.order.id)).toEqual([8]);
  });

  it('an order that is still on the server list is not drawn twice while it flashes', () => {
    const flashes = { 7: makeFlash(order(7), 1000, 5000) };
    expect(visibleTickets([order(7)], 5000, flashes, 5100).map((t) => t.flash)).toEqual([false]);
  });

  it('tickets are in order number order', () => {
    expect(visibleTickets([order(9), order(3), order(5)], 0, {}, 0).map((t) => t.order.id)).toEqual([3, 5, 9]);
  });

  it('pruneFlashes keeps the same object when nothing expired', () => {
    const flashes = { 1: makeFlash(order(1), 0, 0) };
    expect(pruneFlashes(flashes, 100)).toBe(flashes);
    expect(pruneFlashes(flashes, FLASH_MS)).toEqual({});
  });

  it('a new ticket is only new after the first poll, and a flashing order is never new', () => {
    const first = findNewTickets(null, [order(1), order(2)], {});
    expect(first.fresh).toEqual([]);
    const next = findNewTickets(first.known, [order(1), order(2), order(3)], {});
    expect(next.fresh).toEqual([3]);
    const flashing = findNewTickets(new Set([1]), [order(1), order(2)], { 2: makeFlash(order(2), 0, 0) });
    expect(flashing.fresh).toEqual([]);
  });
});

describe('readyErrorMessage', () => {
  it('uses the legacy kitchen sentences and a connection hint for anything else', () => {
    expect(readyErrorMessage('order_not_editable')).toBe('That order was already closed by the cashier.');
    expect(readyErrorMessage('not_allowed')).toBe('This account cannot mark items ready.');
    expect(readyErrorMessage('network_error')).toContain('Check the connection');
    expect(readyErrorMessage(undefined)).toContain('tap again');
  });
});
