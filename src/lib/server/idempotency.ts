import { createHash } from 'node:crypto';
import type { CreateOrderItemInput } from '@/lib/contract';

export const IDEMPOTENCY_KEY_MIN_LENGTH = 16;
export const IDEMPOTENCY_KEY_MAX_LENGTH = 128;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/;

export class IdempotencyValidationError extends Error {
  readonly code: string;
  constructor(message: string, code = 'INVALID_ORDER_ITEMS') {
    super(message);
    this.code = code;
  }
}

export function normalizeIdempotencyKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (key.length < IDEMPOTENCY_KEY_MIN_LENGTH || key.length > IDEMPOTENCY_KEY_MAX_LENGTH) {
    return null;
  }
  if (!IDEMPOTENCY_KEY_PATTERN.test(key)) return null;
  return key;
}

export function normalizeOrderItems(raw: unknown): CreateOrderItemInput[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new IdempotencyValidationError('Order must contain at least one item', 'EMPTY_ORDER');
  }
  if (raw.length > 50) {
    throw new IdempotencyValidationError('Too many line items in order', 'TOO_MANY_ITEMS');
  }

  return raw.map((entry) => {
    if (entry === null || typeof entry !== 'object') {
      throw new IdempotencyValidationError('Invalid order item');
    }
    const item = entry as Partial<CreateOrderItemInput>;
    if (
      typeof item.menuItemId !== 'number' ||
      !Number.isInteger(item.menuItemId) ||
      item.menuItemId <= 0
    ) {
      throw new IdempotencyValidationError('Invalid menu item ID');
    }
    if (
      typeof item.quantity !== 'number' ||
      !Number.isInteger(item.quantity) ||
      item.quantity <= 0 ||
      item.quantity > 99
    ) {
      throw new IdempotencyValidationError('Quantity must be between 1 and 99', 'INVALID_QUANTITY');
    }
    const rawModifiers = Array.isArray(item.modifierIds) ? item.modifierIds : [];
    if (rawModifiers.length > 30) {
      throw new IdempotencyValidationError('Too many modifiers on an order line', 'TOO_MANY_MODIFIERS');
    }
    const modifierIds: number[] = [];
    for (const modId of rawModifiers) {
      if (typeof modId !== 'number' || !Number.isInteger(modId) || modId <= 0) {
        throw new IdempotencyValidationError('Invalid modifier ID', 'INVALID_MODIFIER');
      }
      if (!modifierIds.includes(modId)) modifierIds.push(modId);
    }
    return { menuItemId: item.menuItemId, quantity: item.quantity, modifierIds };
  });
}

export function computeOrderDigest(
  tableCode: string,
  notes: string,
  items: CreateOrderItemInput[],
): string {
  const canonicalItems = items
    .map((item) =>
      JSON.stringify({
        menuItemId: item.menuItemId,
        quantity: item.quantity,
        modifierIds: [...item.modifierIds].sort((a, b) => a - b),
      }),
    )
    .sort();
  const payload = JSON.stringify({
    tableCode: tableCode.trim().toUpperCase(),
    notes: notes.trim(),
    items: canonicalItems,
  });
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}
