/** When a screen read runs again after a live event (PORT_PLAN.md 23.8). */
import { describe, expect, it } from 'vitest';
import { createVersionGate } from '../../src/lib/live/gate';

describe('createVersionGate', () => {
  it('does not read again on the first event when the first read saw the same numbers', () => {
    const gate = createVersionGate(['orders', 'settings']);
    expect(gate.read({ orders: 5, settings: 2 })).toBe(false);
    expect(gate.event({ orders: 5, settings: 2 })).toBe(false);
  });

  it('reads again when something changed between the read and the stream', () => {
    const gate = createVersionGate(['orders', 'settings']);
    gate.read({ orders: 5, settings: 2 });
    expect(gate.event({ orders: 6, settings: 2 })).toBe(true);
    expect(gate.read({ orders: 6, settings: 2 })).toBe(false);
    expect(gate.event({ orders: 6, settings: 3 })).toBe(true);
  });

  it('holds an event that comes before the first read, and lets the read decide', () => {
    const same = createVersionGate(['menu']);
    expect(same.event({ menu: 3 })).toBe(false);
    expect(same.read({ menu: 3 })).toBe(false);

    const older = createVersionGate(['menu']);
    older.event({ menu: 4 });
    expect(older.read({ menu: 3 })).toBe(true);

    const newer = createVersionGate(['menu']);
    newer.event({ menu: 3 });
    expect(newer.read({ menu: 4 })).toBe(false);
  });

  it('does not loop when the table keeps moving: a read newer than the event is enough', () => {
    const gate = createVersionGate(['orders']);
    gate.read({ orders: 1 });
    expect(gate.event({ orders: 2 })).toBe(true);
    expect(gate.read({ orders: 3 })).toBe(false);
    expect(gate.event({ orders: 3 })).toBe(false);
  });

  it('reads again on a restored database whose numbers went back', () => {
    const gate = createVersionGate(['orders']);
    gate.read({ orders: 90 });
    expect(gate.event({ orders: 12 })).toBe(true);
    expect(gate.read({ orders: 12 })).toBe(false);
  });

  it('falls back to reading on every event when the answer has no usable numbers', () => {
    const none = createVersionGate(['orders']);
    none.read(undefined);
    expect(none.event({ orders: 1 })).toBe(true);

    const partial = createVersionGate(['orders', 'menu']);
    partial.read({ orders: 1 });
    expect(partial.event({ orders: 1, menu: 1 })).toBe(true);

    const bad = createVersionGate(['orders']);
    bad.read({ orders: '1' });
    expect(bad.event({ orders: 1 })).toBe(true);

    const held = createVersionGate(['orders']);
    held.event({ orders: 1 });
    expect(held.read(null)).toBe(true);
  });

  it('ignores a topic the stream does not carry', () => {
    const gate = createVersionGate(['orders', 'menu']);
    gate.read({ orders: 1, menu: 1 });
    expect(gate.event({ orders: 1 })).toBe(false);
    expect(gate.event({ orders: 2 })).toBe(true);
  });
});
