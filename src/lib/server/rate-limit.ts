interface Bucket {
  count: number;
  resetAt: number;
}

interface Limiter {
  buckets: Map<string, Bucket>;
  overflow: Bucket;
}

export const MAX_RATE_LIMIT_KEYS = 5000;

const limiters = new Map<string, Limiter>();

function consume(bucket: Bucket, limit: number): boolean {
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}

/**
 * The live bucket of a key. Every limiter name has its own bounded set of keys,
 * so filling one never affects another. A full limiter drops expired keys only:
 * a live count is never forgotten, and keys that find no room share one
 * overflow bucket.
 */
function bucketFor(name: string, key: string, windowMs: number): Bucket {
  const now = Date.now();
  let limiter = limiters.get(name);
  if (!limiter) {
    limiter = { buckets: new Map(), overflow: { count: 0, resetAt: 0 } };
    limiters.set(name, limiter);
  }
  const { buckets } = limiter;
  const bucketKey = key || 'unknown';

  const known = buckets.get(bucketKey);
  if (known && known.resetAt > now) return known;

  if (!known && buckets.size >= MAX_RATE_LIMIT_KEYS) {
    for (const [otherKey, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(otherKey);
    }
    if (buckets.size >= MAX_RATE_LIMIT_KEYS) {
      if (limiter.overflow.resetAt <= now) limiter.overflow = { count: 0, resetAt: now + windowMs };
      return limiter.overflow;
    }
  }
  const fresh: Bucket = { count: 0, resetAt: now + windowMs };
  buckets.set(bucketKey, fresh);
  return fresh;
}

/** Counts one attempt and tells whether it is within the limit. */
export function checkRateLimit(name: string, key: string, limit: number, windowMs: number): boolean {
  return consume(bucketFor(name, key, windowMs), limit);
}

/** Tells whether another attempt would be within the limit, without counting one. */
export function hasRateLimitRoom(name: string, key: string, limit: number, windowMs: number): boolean {
  return bucketFor(name, key, windowMs).count < limit;
}

export function resetRateLimitsForTest(): void {
  limiters.clear();
}
