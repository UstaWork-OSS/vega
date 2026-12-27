import { appUrl } from '@/lib/env';
import { jsonError } from './http';

function parseOrigin(headerValue: string | null): string | null {
  if (!headerValue) return null;
  try {
    return new URL(headerValue).origin;
  } catch {
    return null;
  }
}

export function isSameOrigin(request: Request, allowedOrigin?: string): boolean {
  const originHeader = request.headers.get('origin');
  const refererHeader = request.headers.get('referer');

  const sourceOrigin = parseOrigin(originHeader) ?? parseOrigin(refererHeader);
  if (!sourceOrigin) {
    return false;
  }

  let expectedOrigin = allowedOrigin;
  if (!expectedOrigin) {
    try {
      expectedOrigin = appUrl().origin;
    } catch {
      expectedOrigin = undefined;
    }
  }

  if (expectedOrigin && sourceOrigin === expectedOrigin) {
    return true;
  }

  const host = request.headers.get('host');
  if (host) {
    const sourceUrl = new URL(sourceOrigin);
    if (sourceUrl.host === host) {
      return true;
    }
  }

  return false;
}

export function requireSameOrigin(request: Request): Response | null {
  if (!isSameOrigin(request)) {
    return jsonError('Cross-origin request rejected', 403, 'CSRF_REJECTED');
  }
  return null;
}
