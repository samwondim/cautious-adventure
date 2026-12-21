import { describe, expect, it } from 'vitest';
import { orderCategories } from '../../src/server/import/defaults';
import { rebuildStaff } from '../../src/server/import/staff';

describe('rebuildStaff', () => {
  it('makes anyone seen as a waiter a waitress, everyone else a cashier', () => {
    const staff = rebuildStaff(
      [
        { id: 4, name: 'Elias', as: 'completed_by' },
        { id: 10, name: 'Netsanet', as: 'waiter' },
        { id: 10, name: 'Netsanet', as: 'completed_by' },
      ],
      [],
    );
    expect(staff.map((s) => [s.id, s.role])).toEqual([
      [4, 'cashier'],
      [10, 'waitress'],
    ]);
  });

  it('renames the higher ID when two IDs share a name (case-insensitive)', () => {
    const staff = rebuildStaff(
      [
        { id: 17, name: 'Belete', as: 'captured_by' },
        { id: 6, name: 'belete', as: 'completed_by' },
      ],
      [],
    );
    expect(staff.map((s) => s.name)).toEqual(['belete', 'Belete (17)']);
  });

  it('adds kitchen accounts after the highest legacy ID', () => {
    const staff = rebuildStaff([{ id: 17, name: 'Belete', as: 'captured_by' }], ['Kitchen']);
    expect(staff.at(-1)).toMatchObject({ id: 18, name: 'Kitchen', role: 'kitchen' });
  });

  it('never creates an admin', () => {
    const staff = rebuildStaff([{ id: 1, name: 'Abel', as: 'completed_by' }]);
    expect(staff.some((s) => s.role === 'admin')).toBe(false);
  });

  it('refuses an ID that appears under two names', () => {
    expect(() =>
      rebuildStaff(
        [
          { id: 3, name: 'Leul', as: 'completed_by' },
          { id: 3, name: 'Leule', as: 'captured_by' },
        ],
        [],
      ),
    ).toThrow(/several names/);
  });
});

describe('orderCategories', () => {
  it('keeps the legacy order, then alphabetical, and marks drinks as not for the kitchen', () => {
    expect(orderCategories(['Lomi', 'Drinks', 'Extras', 'BEU', 'Chaofan', 'Hotdog & Steak', 'Drinks'])).toEqual([
      { name: 'Chaofan', sortOrder: 0, sendsToKitchen: true },
      { name: 'Hotdog & Steak', sortOrder: 1, sendsToKitchen: true },
      { name: 'Drinks', sortOrder: 2, sendsToKitchen: false },
      { name: 'Extras', sortOrder: 3, sendsToKitchen: true },
      { name: 'BEU', sortOrder: 4, sendsToKitchen: true },
      { name: 'Lomi', sortOrder: 5, sendsToKitchen: true },
    ]);
  });
});
