import type { getDict } from '@/lib/copy';
import { ApiClientError } from '@/lib/vega-client';

export type GuestCopy = ReturnType<typeof getDict>;

const ORDER_CODES: readonly string[] = [
  'INVALID_IDEMPOTENCY_KEY',
  'EMPTY_ORDER',
  'TOO_MANY_ITEMS',
  'INVALID_QUANTITY',
  'INVALID_MODIFIER',
  'INVALID_ORDER_ITEMS',
  'INVALID_TABLE_CODE',
  'ITEM_NOT_FOUND',
  'ITEM_UNAVAILABLE',
];

/** The text a guest reads for a failed request; never the server's own message. */
export function resolveGuestError(err: unknown, d: GuestCopy, fallback: string): string {
  if (!(err instanceof ApiClientError)) return fallback;
  if (err.status === 413) return d.payloadTooLarge;
  if (err.status === 429 || err.code === 'RATE_LIMITED') return d.rateLimited;
  if (err.code === 'VISIT_REQUIRED') return d.visit.required;
  if (err.code === 'INVALID_VISIT_CODE') return d.visit.invalidCode;
  if (err.code === 'IDEMPOTENCY_CONFLICT') return d.orderConflict;
  if (err.code === 'TABLE_NOT_FOUND') return d.tableNotFound;
  if (err.code && ORDER_CODES.includes(err.code)) return d.orderInvalid;
  return fallback;
}

/**
 * The text for a refused table code. A code with too many wrong tries stays
 * blocked until staff issue a new one, so waiting a moment is not enough.
 */
export function resolveVisitCodeError(err: unknown, d: GuestCopy): string {
  if (err instanceof ApiClientError && err.code === 'RATE_LIMITED') return d.visit.tooManyTries;
  return resolveGuestError(err, d, d.visit.error);
}

/** The guest has no live grant for the table: a new code is needed. */
export function isVisitRequired(err: unknown): boolean {
  return err instanceof ApiClientError && err.status === 403 && err.code === 'VISIT_REQUIRED';
}

/** The guest may no longer read a tracked order. */
export function isOrderAccessLost(err: unknown): boolean {
  return err instanceof ApiClientError && (err.status === 401 || err.status === 403);
}
