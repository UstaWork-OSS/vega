import type { ApiError } from '@/lib/contract';
import { trustedProxyHops } from '@/lib/env';

export { safeRedirectPath } from './redirect';

export const DEFAULT_MAX_BODY_BYTES = 16 * 1024;

export function jsonError(error: string, status: number, code?: string): Response {
  const body: ApiError = code ? { error, code } : { error };
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

export type JsonReadResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: 400 | 413; error: string };

async function readBodyTextWithCap(
  request: Request,
  maxBytes: number,
): Promise<JsonReadResult<string> | { ok: true; text: string }> {
  const contentLength = request.headers.get('content-length');
  if (contentLength) {
    const len = Number.parseInt(contentLength, 10);
    if (Number.isFinite(len) && len > maxBytes) {
      return { ok: false, status: 413, error: 'Request body too large' };
    }
  }

  if (!request.body) {
    return { ok: true, text: '' };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false, status: 413, error: 'Request body too large' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: 'Unable to read request body' };
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder('utf-8').decode(merged) };
}

export async function readJsonBody<T>(
  request: Request,
  maxBytes = DEFAULT_MAX_BODY_BYTES,
): Promise<JsonReadResult<T>> {
  const raw = await readBodyTextWithCap(request, maxBytes);
  if (!raw.ok) {
    return { ok: false, status: raw.status, error: raw.error };
  }
  const text = 'text' in raw ? raw.text : '';

  if (!text.trim()) {
    return { ok: false, status: 400, error: 'Empty request body' };
  }

  try {
    const parsed = JSON.parse(text) as T;
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'Expected JSON object' };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, status: 400, error: 'Invalid JSON body' };
  }
}

export function getClientIp(request: Request, hopsOverride?: number): string {
  const hops = typeof hopsOverride === 'number' ? hopsOverride : trustedProxyHops();
  if (hops > 0) {
    const xff = request.headers.get('x-forwarded-for');
    if (xff) {
      const parts = xff
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        const idx = Math.max(0, parts.length - hops);
        return parts[idx] ?? 'unknown';
      }
    }
    const realIp = request.headers.get('x-real-ip')?.trim();
    if (realIp) {
      return realIp;
    }
  }
  return 'unknown';
}

const publicRateBuckets = new Map<string, { count: number; resetAt: number }>();
const MAX_PUBLIC_RATE_BUCKETS = 5000;

export function checkPublicRateLimit(
  bucketName: string,
  key: string,
  limit: number,
  windowMs: number,
): boolean {
  const now = Date.now();
  if (publicRateBuckets.size > MAX_PUBLIC_RATE_BUCKETS) {
    for (const [bucketKey, entry] of publicRateBuckets) {
      if (entry.resetAt <= now) publicRateBuckets.delete(bucketKey);
    }
    if (publicRateBuckets.size > MAX_PUBLIC_RATE_BUCKETS) {
      publicRateBuckets.clear();
    }
  }
  const fullKey = `${bucketName}:${key || 'unknown'}`;
  const bucket = publicRateBuckets.get(fullKey);
  if (bucket && bucket.resetAt > now) {
    if (bucket.count >= limit) {
      return false;
    }
    bucket.count += 1;
    return true;
  }
  publicRateBuckets.set(fullKey, { count: 1, resetAt: now + windowMs });
  return true;
}

export function resetPublicRateLimitsForTest(): void {
  publicRateBuckets.clear();
}
