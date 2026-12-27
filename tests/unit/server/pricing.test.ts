import { describe, expect, it } from 'vitest';
import {
  calculateOrderTotals,
  PricingValidationError,
  type PricedMenuItem,
  type PricedModifier,
} from '@/lib/server/pricing';

const items = new Map<number, PricedMenuItem>([
  [1, { id: 1, nameEn: 'Smash Burger', nameTr: 'Smash Burger', priceKurus: 44000, available: true }],
  [2, { id: 2, nameEn: 'Truffle Fries', nameTr: 'Trüflü Patates', priceKurus: 19500, available: true }],
  [3, { id: 3, nameEn: 'Sold Out Tart', nameTr: 'Tükendi', priceKurus: 25000, available: false }],
]);

const modifiers = new Map<number, PricedModifier>([
  [10, { id: 10, itemId: 1, nameEn: 'Extra Patty', nameTr: 'Ekstra Köfte', priceKurus: 11000 }],
  [11, { id: 11, itemId: 1, nameEn: 'Truffle Aioli', nameTr: 'Trüflü Aioli', priceKurus: 4000 }],
  [20, { id: 20, itemId: 2, nameEn: 'Herb Mayo', nameTr: 'Otlu Mayonez', priceKurus: 2500 }],
]);

describe('calculateOrderTotals', () => {
  it('computes line totals and order total strictly from DB prices in kurus', () => {
    const result = calculateOrderTotals(
      [
        { menuItemId: 1, quantity: 2, modifierIds: [10, 11] },
        { menuItemId: 2, quantity: 1, modifierIds: [] },
      ],
      items,
      modifiers,
    );

    // (44000 + 11000 + 4000) * 2 = 118000; + 19500 = 137500
    expect(result.totalKurus).toBe(137500);
    expect(result.lines).toHaveLength(2);
    expect(result.lines[0].lineTotalKurus).toBe(118000);
    expect(result.lines[1].lineTotalKurus).toBe(19500);
  });

  it('deduplicates repeated modifier IDs on the same line', () => {
    const result = calculateOrderTotals(
      [{ menuItemId: 1, quantity: 1, modifierIds: [10, 10] }],
      items,
      modifiers,
    );
    expect(result.totalKurus).toBe(55000);
    expect(result.lines[0].modifiers).toHaveLength(1);
  });

  it('rejects empty orders, invalid quantities, unavailable items, and mismatched modifiers', () => {
    expect(() => calculateOrderTotals([], items, modifiers)).toThrow(PricingValidationError);
    expect(() =>
      calculateOrderTotals([{ menuItemId: 1, quantity: 0, modifierIds: [] }], items, modifiers),
    ).toThrow('Quantity');
    expect(() =>
      calculateOrderTotals([{ menuItemId: 1, quantity: -2, modifierIds: [] }], items, modifiers),
    ).toThrow('Quantity');
    expect(() =>
      calculateOrderTotals([{ menuItemId: 3, quantity: 1, modifierIds: [] }], items, modifiers),
    ).toThrow('unavailable');
    expect(() =>
      calculateOrderTotals([{ menuItemId: 999, quantity: 1, modifierIds: [] }], items, modifiers),
    ).toThrow('not found');
    expect(() =>
      calculateOrderTotals([{ menuItemId: 1, quantity: 1, modifierIds: [20] }], items, modifiers),
    ).toThrow('does not belong');
  });
});
