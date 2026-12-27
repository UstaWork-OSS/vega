import type { MenuItemDto } from '@/lib/contract';

export const MAX_LINE_QUANTITY = 99;

export interface CartEntry {
  key: string;
  menuItem: MenuItemDto;
  modifierIds: number[];
  quantity: number;
}

export interface RestoredCart {
  entries: CartEntry[];
  /** Extras the dish no longer has were left out. */
  extrasRemoved: boolean;
  /** Dishes that are gone or sold out were left out. */
  dishesRemoved: boolean;
}

interface StoredCartLine {
  menuItemId: number;
  modifierIds: number[];
  quantity: number;
}

export function buildCartKey(itemId: number, modifierIds: number[]): string {
  const sorted = [...modifierIds].sort((a, b) => a - b);
  return `${itemId}:${sorted.join(',')}`;
}

export function serializeCart(entries: CartEntry[]): string {
  const lines: StoredCartLine[] = entries.map((entry) => ({
    menuItemId: entry.menuItem.id,
    modifierIds: entry.modifierIds,
    quantity: entry.quantity,
  }));
  return JSON.stringify(lines);
}

function parseLines(raw: string | null): Partial<StoredCartLine>[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((line) => typeof line === 'object' && line !== null);
  } catch {
    return [];
  }
}

/** Rebuilds a stored cart against the current menu, keeping only what can be ordered. */
export function restoreCart(raw: string | null, items: MenuItemDto[]): RestoredCart {
  const byKey = new Map<string, CartEntry>();
  let extrasRemoved = false;
  let dishesRemoved = false;

  for (const line of parseLines(raw)) {
    const quantity = Number(line.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) continue;
    const menuItem = items.find((item) => item.id === line.menuItemId);
    if (!menuItem || !menuItem.available) {
      dishesRemoved = true;
      continue;
    }
    const wanted = Array.isArray(line.modifierIds) ? line.modifierIds : [];
    const modifierIds = wanted.filter((id) => menuItem.modifiers.some((mod) => mod.id === id));
    if (modifierIds.length < wanted.length) extrasRemoved = true;

    // Two lines can become the same dish once an extra is gone.
    const key = buildCartKey(menuItem.id, modifierIds);
    const total = (byKey.get(key)?.quantity ?? 0) + quantity;
    byKey.set(key, { key, menuItem, modifierIds, quantity: Math.min(MAX_LINE_QUANTITY, total) });
  }

  return { entries: [...byKey.values()], extrasRemoved, dishesRemoved };
}
