// Safe for the browser as well: no Node.js module and no environment value.
const BASE_ORIGIN = 'https://vega.invalid';

function hasUnsafeCharacter(value: string): boolean {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f || char === '\\') return true;
  }
  return false;
}

/**
 * The path, query and hash of a redirect target inside this application, or
 * the fallback. The normalized address is what counts: URL parsers drop tabs
 * and newlines and resolve dot segments, so a harmless looking value can still
 * become "//host".
 */
export function safeRedirectPath(raw: string | null | undefined, fallback = '/'): string {
  if (typeof raw !== 'string' || hasUnsafeCharacter(raw)) return fallback;
  const value = raw.trim();
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  try {
    const parsed = new URL(value, BASE_ORIGIN);
    if (parsed.origin !== BASE_ORIGIN || parsed.pathname.startsWith('//')) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
