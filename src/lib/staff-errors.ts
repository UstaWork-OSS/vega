import type { Locale } from '@/lib/contract';
import { getDict } from '@/lib/copy';
import { ApiClientError } from '@/lib/vega-client';

/** The key of the text in the copy for a failed request. */
function textKey(err: ApiClientError): string | undefined {
  if (err.status === 413) return 'PAYLOAD_TOO_LARGE';
  // The server refuses a password only for its length.
  if (err.code === 'INVALID_PASSWORD') return 'INVALID_LENGTH';
  return err.code;
}

/**
 * The text a staff member reads for a failed request, in their language. The
 * server's own message is always English, so it is never shown.
 */
export function resolveStaffError(err: unknown, locale: Locale, fallback: string): string {
  if (!(err instanceof ApiClientError)) return fallback;
  const texts: Readonly<Partial<Record<string, string>>> = getDict(locale).staffErrors;
  const key = textKey(err);
  return (key ? texts[key] : undefined) ?? fallback;
}
