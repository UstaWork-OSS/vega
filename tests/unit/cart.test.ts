import { describe, expect, it } from 'vitest';
import { restoreCart, serializeCart } from '@/lib/cart';
import type { MenuItemDto } from '@/lib/contract';

function dish(id: number, modifierIds: number[], available = true): MenuItemDto {
  return {
    id,
    categoryId: 1,
    slug: `dish-${id}`,
    nameEn: `Dish ${id}`,
    nameTr: `Yemek ${id}`,
    descriptionEn: '',
    descriptionTr: '',
    priceKurus: 10000,
    photoUrl: '',
    dietaryTags: [],
    allergens: [],
    available,
    sortOrder: 1,
    modifiers: modifierIds.map((modId) => ({
      id: modId,
      itemId: id,
      nameEn: 'Extra',
      nameTr: 'Ekstra',
      priceKurus: 500,
      isDefault: false,
    })),
  };
}

describe('restoreCart', () => {
  it('gives back what was stored', () => {
    const raw = JSON.stringify([{ menuItemId: 1, modifierIds: [12, 11], quantity: 2 }]);
    const restored = restoreCart(raw, [dish(1, [11, 12])]);
    expect(restored).toMatchObject({ extrasRemoved: false, dishesRemoved: false });
    expect(restored.entries[0]).toMatchObject({ key: '1:11,12', quantity: 2 });
    expect(serializeCart(restored.entries)).toBe(raw);
  });

  it('drops extras the dish no longer has, rebuilds the key and merges equal lines', () => {
    const raw = JSON.stringify([
      { menuItemId: 1, modifierIds: [99], quantity: 1 },
      { menuItemId: 1, modifierIds: [], quantity: 2 },
    ]);
    const restored = restoreCart(raw, [dish(1, [11])]);
    expect(restored.extrasRemoved).toBe(true);
    expect(restored.entries).toHaveLength(1);
    expect(restored.entries[0]).toMatchObject({ key: '1:', modifierIds: [], quantity: 3 });
  });

  it('reports dishes that are gone or sold out', () => {
    const raw = JSON.stringify([
      { menuItemId: 1, modifierIds: [], quantity: 1 },
      { menuItemId: 2, modifierIds: [], quantity: 1 },
    ]);
    const restored = restoreCart(raw, [dish(1, [], false)]);
    expect(restored).toEqual({ entries: [], extrasRemoved: false, dishesRemoved: true });
  });

  it.each([null, '', 'not json', '{}', '[null, 3, {"quantity": -1}]'])('starts empty for %s', (raw) => {
    expect(restoreCart(raw, [dish(1, [])]).entries).toEqual([]);
  });
});
