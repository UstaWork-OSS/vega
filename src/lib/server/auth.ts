import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import type { StaffRole, StaffUserDto } from '@/lib/contract';
import { db } from '@/lib/db';
import { appUrl } from '@/lib/env';
import { jsonError } from './http';

export const SESSION_COOKIE_NAME = 'vega_session';
const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }
  try {
    const derived = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) {
      return false;
    }
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

function isSecureCookie(): boolean {
  try {
    return appUrl().protocol === 'https:';
  } catch {
    return false;
  }
}

export function buildSessionCookieHeader(token: string, expiresAt: Date): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${expiresAt.toUTCString()}`,
  ];
  if (isSecureCookie()) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function buildClearSessionCookieHeader(): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
  ];
  if (isSecureCookie()) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function parseCookieHeader(header: string | null, name: string): string | null {
  if (!header) return null;
  const pairs = header.split(';');
  for (const pair of pairs) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = pair.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(pair.slice(eqIdx + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

export async function readSessionToken(request?: Request): Promise<string | null> {
  if (request) {
    return parseCookieHeader(request.headers.get('cookie'), SESSION_COOKIE_NAME);
  }
  const store = await cookies();
  return store.get(SESSION_COOKIE_NAME)?.value ?? null;
}

export async function getAuthenticatedStaff(request?: Request): Promise<StaffUserDto | null> {
  const token = await readSessionToken(request);
  if (!token) return null;

  const tokenHash = hashSessionToken(token);
  const res = await db().query<{
    id: number;
    email: string;
    name: string;
    role: StaffRole;
  }>(
    `SELECT u.id, u.email, u.name, u.role
     FROM staff_sessions s
     JOIN staff_users u ON u.id = s.staff_user_id
     WHERE s.token_hash = $1
       AND s.expires_at > NOW()
       AND u.active = TRUE
     LIMIT 1`,
    [tokenHash],
  );

  const row = res.rows[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
  };
}

export function hasRequiredRole(user: StaffUserDto | null, allowedRoles: readonly StaffRole[]): boolean {
  if (!user) return false;
  return allowedRoles.includes(user.role);
}

export async function requireStaff(
  allowedRoles: readonly StaffRole[],
  request?: Request,
): Promise<{ user: StaffUserDto } | { error: Response }> {
  const user = await getAuthenticatedStaff(request);
  if (!user) {
    return { error: jsonError('Authentication required', 401, 'UNAUTHORIZED') };
  }
  if (!hasRequiredRole(user, allowedRoles)) {
    return { error: jsonError('Forbidden: insufficient role', 403, 'FORBIDDEN') };
  }
  return { user };
}

// In-memory rate limiter for login attempts (per IP and per email)
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS_PER_IP = 30;
const MAX_ATTEMPTS_PER_EMAIL = 10;
const attemptBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkLoginRateLimit(ip: string, email: string): boolean {
  const now = Date.now();
  const keys = [
    { key: `ip:${ip || 'unknown'}`, limit: MAX_ATTEMPTS_PER_IP },
    { key: `email:${email.toLowerCase()}`, limit: MAX_ATTEMPTS_PER_EMAIL },
  ];

  for (const entry of keys) {
    const bucket = attemptBuckets.get(entry.key);
    if (bucket && bucket.resetAt > now) {
      if (bucket.count >= entry.limit) {
        return false;
      }
      bucket.count += 1;
    } else {
      attemptBuckets.set(entry.key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    }
  }
  return true;
}

export function resetLoginRateLimitsForTest(): void {
  attemptBuckets.clear();
}

export interface LoginResult {
  ok: true;
  user: StaffUserDto;
  token: string;
  expiresAt: Date;
}

export interface LoginFailure {
  ok: false;
  error: string;
}

/**
 * Opens a session and records the successful sign-in inside the caller's
 * transaction, so neither is ever stored without the other.
 */
export async function openSessionInTx(
  client: TxClient,
  user: { id: number; email: string },
  ipAddress: string,
  userAgent: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await client.query(
    `INSERT INTO staff_sessions (staff_user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [user.id, hashSessionToken(token), expiresAt.toISOString()],
  );
  await client.query(
    `INSERT INTO login_audit (email, staff_user_id, success, ip_address, user_agent)
     VALUES ($1, $2, TRUE, $3, $4)`,
    [user.email, user.id, ipAddress.slice(0, 128), userAgent.slice(0, 256)],
  );
  return { token, expiresAt };
}

export async function loginWithPassword(
  emailRaw: string,
  password: string,
  ipAddress: string,
  userAgent: string,
): Promise<LoginResult | LoginFailure> {
  const email = emailRaw.trim().toLowerCase();
  const client = await db().connect();

  try {
    await client.query('BEGIN');

    const userRes = await client.query<{
      id: number;
      email: string;
      name: string;
      role: StaffRole;
      password_hash: string;
      active: boolean;
    }>(
      `SELECT id, email, name, role, password_hash, active
       FROM staff_users
       WHERE LOWER(email) = $1
       LIMIT 1`,
      [email],
    );

    const found = userRes.rows[0];
    const valid = Boolean(found && found.active && verifyPassword(password, found.password_hash));

    if (!valid || !found) {
      await client.query(
        `INSERT INTO login_audit (email, staff_user_id, success, ip_address, user_agent)
         VALUES ($1, $2, FALSE, $3, $4)`,
        [email, found?.id ?? null, ipAddress.slice(0, 128), userAgent.slice(0, 256)],
      );
      await client.query('COMMIT');
      return { ok: false, error: 'Invalid email or password' };
    }

    const { token, expiresAt } = await openSessionInTx(client, found, ipAddress, userAgent);

    await client.query('COMMIT');

    return {
      ok: true,
      user: {
        id: found.id,
        email: found.email,
        name: found.name,
        role: found.role,
      },
      token,
      expiresAt,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

export async function logoutSession(token: string | null): Promise<void> {
  if (!token) return;
  const tokenHash = hashSessionToken(token);
  await db().query(`DELETE FROM staff_sessions WHERE token_hash = $1`, [tokenHash]);
}

/** The minimum a pg client must offer for transaction-scoped checks. */
export interface TxClient {
  query(queryText: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/**
 * Re-checks a staff member's active flag and role inside an open transaction,
 * locking the row with FOR SHARE so a concurrent demotion or deactivation
 * cannot be bypassed by an in-flight request.
 */
export async function hasStaffRoleInTx(
  client: TxClient,
  staffUserId: number,
  allowedRoles: readonly StaffRole[],
): Promise<boolean> {
  if (!Number.isInteger(staffUserId) || staffUserId <= 0) return false;
  const res = await client.query(
    `SELECT role, active FROM staff_users WHERE id = $1 FOR SHARE`,
    [staffUserId],
  );
  const row = res.rows[0];
  if (!row) return false;
  return (
    row.active === true &&
    typeof row.role === 'string' &&
    (allowedRoles as readonly string[]).includes(row.role)
  );
}
