import type { StaffRole } from '@/lib/contract';
import { safeRedirectPath } from '@/lib/server/redirect';

const ADMIN_ONLY_PREFIXES = ['/admin', '/catalog', '/tables', '/staff'];

/** Where a staff member goes after signing in. Safe in the browser as well. */
export function staffLandingPath(raw: string | null | undefined, role: StaffRole): string {
  const fallback = role === 'admin' ? '/admin' : '/kds';
  const target = safeRedirectPath(raw, fallback);
  const pathname = target.split(/[?#]/)[0];
  const adminOnly = ADMIN_ONLY_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  return adminOnly && role !== 'admin' ? fallback : target;
}
