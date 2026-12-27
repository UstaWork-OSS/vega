import type { CreateOrderItemInput } from '@/lib/contract';

export interface PricedMenuItem {
  id: number;
  nameEn: string;
  nameTr: string;
  priceKurus: number;
  available: boolean;
}

export interface PricedModifier {
  id: number;
  itemId: number;
  nameEn: string;
  nameTr: string;
  priceKurus: number;
}

export interface CalculatedOrderLine {
  menuItemId: number;
  nameEn: string;
  nameTr: string;
  unitPriceKurus: number;
  quantity: number;
  modifiers: Array<{
    id: number;
    nameEn: string;
    nameTr: string;
    priceKurus: number;
  }>;
  lineTotalKurus: number;
}

export interface OrderPricingResult {
  lines: CalculatedOrderLine[];
  totalKurus: number;
}

export class PricingValidationError extends Error {
  readonly code: string;
  constructor(message: string, code = 'INVALID_ORDER_ITEMS') {
    super(message);
    this.code = code;
  }
}

export function calculateOrderTotals(
  inputs: CreateOrderItemInput[],
  itemsById: Map<number, PricedMenuItem>,
  modifiersById: Map<number, PricedModifier>,
): OrderPricingResult {
  if (!Array.isArray(inputs) || inputs.length === 0) {
    throw new PricingValidationError('Order must contain at least one item', 'EMPTY_ORDER');
  }
  if (inputs.length > 50) {
    throw new PricingValidationError('Too many line items in order', 'TOO_MANY_ITEMS');
  }

  const lines: CalculatedOrderLine[] = [];
  let totalKurus = 0;

  for (const input of inputs) {
    if (!Number.isInteger(input.menuItemId) || input.menuItemId <= 0) {
      throw new PricingValidationError('Invalid menu item ID');
    }
    if (!Number.isInteger(input.quantity) || input.quantity <= 0 || input.quantity > 99) {
      throw new PricingValidationError('Quantity must be between 1 and 99', 'INVALID_QUANTITY');
    }

    const menuItem = itemsById.get(input.menuItemId);
    if (!menuItem) {
      throw new PricingValidationError(`Menu item ${input.menuItemId} not found`, 'ITEM_NOT_FOUND');
    }
    if (!menuItem.available) {
      throw new PricingValidationError(`Menu item "${menuItem.nameEn}" is currently unavailable`, 'ITEM_UNAVAILABLE');
    }

    const rawModifierIds = Array.isArray(input.modifierIds) ? input.modifierIds : [];
    const seenModIds = new Set<number>();
    const resolvedModifiers: CalculatedOrderLine['modifiers'] = [];
    let modifiersSum = 0;

    for (const modId of rawModifierIds) {
      if (!Number.isInteger(modId) || modId <= 0) {
        throw new PricingValidationError('Invalid modifier ID');
      }
      if (seenModIds.has(modId)) continue;
      seenModIds.add(modId);

      const mod = modifiersById.get(modId);
      if (!mod || mod.itemId !== menuItem.id) {
        throw new PricingValidationError(`Modifier ${modId} does not belong to item ${menuItem.id}`, 'INVALID_MODIFIER');
      }
      modifiersSum += mod.priceKurus;
      resolvedModifiers.push({
        id: mod.id,
        nameEn: mod.nameEn,
        nameTr: mod.nameTr,
        priceKurus: mod.priceKurus,
      });
    }

    const unitWithMods = menuItem.priceKurus + modifiersSum;
    const lineTotalKurus = unitWithMods * input.quantity;
    if (lineTotalKurus <= 0) {
      throw new PricingValidationError('Line total must be positive');
    }

    totalKurus += lineTotalKurus;
    lines.push({
      menuItemId: menuItem.id,
      nameEn: menuItem.nameEn,
      nameTr: menuItem.nameTr,
      unitPriceKurus: menuItem.priceKurus,
      quantity: input.quantity,
      modifiers: resolvedModifiers,
      lineTotalKurus,
    });
  }

  return { lines, totalKurus };
}
