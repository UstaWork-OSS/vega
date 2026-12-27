import { describe, expect, it } from 'vitest';
import { getClientIp } from '@/lib/server/http';
import {
  computeOrderDigest,
  IdempotencyValidationError,
  normalizeIdempotencyKey,
  normalizeOrderItems,
} from '@/lib/server/idempotency';

describe('normalizeIdempotencyKey', () => {
  it('accepts unguessable keys between 16 and 128 characters', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    expect(normalizeIdempotencyKey(uuid)).toBe(uuid);
    expect(normalizeIdempotencyKey(`  ${uuid}  `)).toBe(uuid);
  });

  it('rejects short, malformed or non-string keys', () => {
    expect(normalizeIdempotencyKey('too-short')).toBeNull();
    expect(normalizeIdempotencyKey('has spaces inside the key')).toBeNull();
    expect(normalizeIdempotencyKey(`a${'b'.repeat(128)}`)).toBeNull();
    expect(normalizeIdempotencyKey(42)).toBeNull();
    expect(normalizeIdempotencyKey(undefined)).toBeNull();
  });
});

describe('normalizeOrderItems', () => {
  it('normalizes valid lines and deduplicates modifier IDs', () => {
    const items = normalizeOrderItems([
      { menuItemId: 1, quantity: 2, modifierIds: [10, 10, 11] },
    ]);
    expect(items).toEqual([{ menuItemId: 1, quantity: 2, modifierIds: [10, 11] }]);
  });

  it('rejects empty orders, non-positive quantities and invalid IDs', () => {
    expect(() => normalizeOrderItems([])).toThrow(IdempotencyValidationError);
    expect(() => normalizeOrderItems('nope')).toThrow(IdempotencyValidationError);
    expect(() => normalizeOrderItems([{ menuItemId: 1, quantity: 0, modifierIds: [] }])).toThrow(
      IdempotencyValidationError,
    );
    expect(() => normalizeOrderItems([{ menuItemId: -1, quantity: 1, modifierIds: [] }])).toThrow(
      IdempotencyValidationError,
    );
    expect(() =>
      normalizeOrderItems([{ menuItemId: 1, quantity: 1, modifierIds: ['x'] }]),
    ).toThrow(IdempotencyValidationError);
  });
});

describe('computeOrderDigest', () => {
  const base = [{ menuItemId: 1, quantity: 2, modifierIds: [11, 10] }];

  it('is stable across modifier order and line order', () => {
    const a = computeOrderDigest('T02', 'no pickles', base);
    const b = computeOrderDigest('t02', 'no pickles', [{ menuItemId: 1, quantity: 2, modifierIds: [10, 11] }]);
    const c = computeOrderDigest('T02', 'no pickles', [
      { menuItemId: 2, quantity: 1, modifierIds: [] },
      { menuItemId: 1, quantity: 2, modifierIds: [10, 11] },
    ]);
    const d = computeOrderDigest('T02', 'no pickles', [
      { menuItemId: 1, quantity: 2, modifierIds: [10, 11] },
      { menuItemId: 2, quantity: 1, modifierIds: [] },
    ]);
    expect(a).toBe(b);
    expect(c).toBe(d);
  });

  it('changes when the table, notes or content change', () => {
    const a = computeOrderDigest('T02', '', base);
    expect(computeOrderDigest('T03', '', base)).not.toBe(a);
    expect(computeOrderDigest('T02', 'extra napkins', base)).not.toBe(a);
    expect(computeOrderDigest('T02', '', [{ menuItemId: 1, quantity: 3, modifierIds: [10, 11] }])).not.toBe(a);
  });
});

describe('getClientIp', () => {
  it('ignores forwarding headers when no trusted proxy hop is configured', () => {
    const req = new Request('https://vega.example/api/auth/login', {
      headers: { 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '198.51.100.7' },
    });
    expect(getClientIp(req, 0)).toBe('unknown');
  });

  it('reads the trusted hop position from X-Forwarded-For when proxies are trusted', () => {
    const req = new Request('https://vega.example/api/auth/login', {
      headers: { 'x-forwarded-for': '203.0.113.9, 10.0.0.1' },
    });
    expect(getClientIp(req, 1)).toBe('10.0.0.1');
    expect(getClientIp(req, 2)).toBe('203.0.113.9');
  });
});
