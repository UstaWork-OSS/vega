import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkLoginEmailLimit, checkLoginIpLimit } from '@/lib/server/auth';
import { checkPublicRateLimit } from '@/lib/server/http';
import { hasRateLimitRoom, MAX_RATE_LIMIT_KEYS, resetRateLimitsForTest } from '@/lib/server/rate-limit';

const WINDOW_MS = 60_000;

describe('rate limits at capacity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetRateLimitsForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const fill = (name: string, count = MAX_RATE_LIMIT_KEYS) => {
    for (let i = 0; i < count; i += 1) checkPublicRateLimit(name, `filler-${i}`, 2, WINDOW_MS);
  };

  it('keeps a live count when many other keys arrive', () => {
    expect(checkPublicRateLimit('a', 'guest', 1, WINDOW_MS)).toBe(true);
    fill('a', MAX_RATE_LIMIT_KEYS + 10);
    expect(checkPublicRateLimit('a', 'guest', 1, WINDOW_MS)).toBe(false);
  });

  it('lets new keys share one overflow bucket, without touching another limiter', () => {
    fill('a');
    expect(checkPublicRateLimit('a', 'new-1', 2, WINDOW_MS)).toBe(true);
    expect(checkPublicRateLimit('a', 'new-2', 2, WINDOW_MS)).toBe(true);
    expect(checkPublicRateLimit('a', 'new-3', 2, WINDOW_MS)).toBe(false);
    expect(checkPublicRateLimit('a', 'filler-0', 2, WINDOW_MS)).toBe(true);
    expect(checkPublicRateLimit('b', 'new-3', 2, WINDOW_MS)).toBe(true);
  });

  it('tells whether there is room without counting an attempt', () => {
    for (let i = 0; i < 5; i += 1) expect(hasRateLimitRoom('a', 'code', 1, WINDOW_MS)).toBe(true);
    expect(checkPublicRateLimit('a', 'code', 1, WINDOW_MS)).toBe(true);
    expect(hasRateLimitRoom('a', 'code', 1, WINDOW_MS)).toBe(false);
    vi.advanceTimersByTime(WINDOW_MS + 1);
    expect(hasRateLimitRoom('a', 'code', 1, WINDOW_MS)).toBe(true);
  });

  it('makes room again once entries have expired', () => {
    fill('a');
    for (let i = 0; i < 3; i += 1) checkPublicRateLimit('a', `new-${i}`, 2, WINDOW_MS);
    vi.advanceTimersByTime(WINDOW_MS + 1);
    for (let i = 0; i < 5; i += 1) {
      expect(checkPublicRateLimit('a', `later-${i}`, 2, WINDOW_MS)).toBe(true);
    }
  });

  it('bounds the sign-in limits the same way', () => {
    for (let i = 0; i < 30; i += 1) checkLoginIpLimit('10.0.0.1');
    for (let i = 0; i < MAX_RATE_LIMIT_KEYS + 100; i += 1) checkLoginEmailLimit(`${i}@vega.example`);
    expect(checkLoginEmailLimit('one-more@vega.example')).toBe(false);
    expect(checkLoginIpLimit('10.0.0.1')).toBe(false);
    expect(checkLoginIpLimit('10.0.0.2')).toBe(true);
  });
});
