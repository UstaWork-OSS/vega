/** What this browser session needs to follow an order it sent. */
export interface TrackedOrderRef {
  id: number;
  token: string;
}

const MAX_ORDER_REFS = 10;
// Earlier versions kept the references in localStorage, where they outlived
// the visit.
const LEGACY_KEY_PREFIX = 'vega_orders_';

function storageKey(tableCode: string): string {
  return `vega_order_refs_${tableCode.toUpperCase()}`;
}

function isOrderRef(value: unknown): value is TrackedOrderRef {
  if (typeof value !== 'object' || value === null) return false;
  const ref = value as Partial<TrackedOrderRef>;
  return Number.isInteger(ref.id) && typeof ref.token === 'string' && ref.token.length > 0;
}

export function readOrderRefs(tableCode: string | null): TrackedOrderRef[] {
  if (!tableCode) return [];
  try {
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(storageKey(tableCode)) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter(isOrderRef).slice(0, MAX_ORDER_REFS) : [];
  } catch {
    return [];
  }
}

/** Stores the newest references and returns the ones that were kept. */
export function writeOrderRefs(tableCode: string, refs: TrackedOrderRef[]): TrackedOrderRef[] {
  const kept = refs.slice(0, MAX_ORDER_REFS);
  try {
    if (kept.length === 0) {
      window.sessionStorage.removeItem(storageKey(tableCode));
    } else {
      window.sessionStorage.setItem(storageKey(tableCode), JSON.stringify(kept));
    }
  } catch {
    // Without storage the orders are followed until the page is left.
  }
  return kept;
}

export function deleteLegacyOrderRefs(): void {
  try {
    const storage = window.localStorage;
    const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
    for (const key of keys) {
      if (key?.startsWith(LEGACY_KEY_PREFIX)) storage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
}
