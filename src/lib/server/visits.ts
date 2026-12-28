import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { RedeemVisitCodeRequest, VisitGrantDto } from '@/lib/contract';
import { db } from '@/lib/db';
import { appKey } from '@/lib/secret';
import { isSecureCookie, parseCookieHeader, type TxClient } from './auth';
import { checkRateLimit, hasRateLimitRoom } from './rate-limit';

export const VISIT_COOKIE_NAME = 'vega_visit';

// Without 0, 1, I, L and O, which are easily misread.
const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const CODE_LENGTH = 6;
const CODE_TTL_MINUTES = 10;
const GRANT_TTL_HOURS = 4;

// Wrong tries one issued code survives, from all addresses together. The window
// is the code's whole life, so a code never gets a second budget.
export const MAX_WRONG_CODE_TRIES = 300;
const WRONG_CODE_WINDOW_MS = CODE_TTL_MINUTES * 60 * 1000;

export class VisitServiceError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, message: string, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function createVisitCode(): string {
  return Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
}

function normalizeVisitCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const code = value.replace(/[\s-]/g, '').toUpperCase();
  return /^[A-Z0-9]{6}$/.test(code) ? code : null;
}

export function normalizeTableCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const code = value.trim().toUpperCase();
  return /^[A-Z0-9_-]{1,32}$/.test(code) ? code : null;
}

/** Keyed and bound to its visit: a short code could be guessed from a plain hash. */
function hashVisitCode(visitId: number, code: string): string {
  return createHmac('sha256', appKey('visit-code')).update(`${visitId}:${code}`).digest('hex');
}

function hashGrantToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** A cookie for the browser session: it has no Expires, the grant ends on the server. */
export function buildVisitCookieHeader(token: string): string {
  const parts = [`${VISIT_COOKIE_NAME}=${token}`, 'Path=/api', 'HttpOnly', 'SameSite=Lax'];
  if (isSecureCookie()) parts.push('Secure');
  return parts.join('; ');
}

export function readVisitToken(request: Request): string | null {
  return parseCookieHeader(request.headers.get('cookie'), VISIT_COOKIE_NAME);
}

/**
 * Opens a visit at the table, or keeps the one that is open, and gives it a new
 * code in place of the old one. The caller holds the lock of lockTableInTx.
 */
export async function issueVisitCodeInTx(
  client: TxClient,
  tableId: number,
): Promise<{ visitId: number; opened: boolean; code: string; expiresAt: string }> {
  const open = await client.query(
    `SELECT id FROM table_visits WHERE table_id = $1 AND ended_at IS NULL`,
    [tableId],
  );
  const opened = open.rows.length === 0;
  const visit = opened
    ? await client.query(`INSERT INTO table_visits (table_id) VALUES ($1) RETURNING id`, [tableId])
    : open;
  const visitId = Number(visit.rows[0].id);

  await client.query(
    `UPDATE visit_codes SET revoked_at = clock_timestamp() WHERE visit_id = $1 AND revoked_at IS NULL`,
    [visitId],
  );
  const code = createVisitCode();
  const issued = await client.query(
    `INSERT INTO visit_codes (visit_id, code_hash, expires_at)
     VALUES ($1, $2, clock_timestamp() + make_interval(mins => $3::int))
     RETURNING expires_at`,
    [visitId, hashVisitCode(visitId, code), CODE_TTL_MINUTES],
  );
  return { visitId, opened, code, expiresAt: (issued.rows[0].expires_at as Date).toISOString() };
}

/**
 * Ends the table's visit, if one is open, and revokes its code and every grant.
 * The caller holds the lock of lockTableInTx.
 */
export async function endVisitInTx(client: TxClient, tableId: number): Promise<void> {
  const ended = await client.query(
    `UPDATE table_visits SET ended_at = clock_timestamp()
     WHERE table_id = $1 AND ended_at IS NULL
     RETURNING id`,
    [tableId],
  );
  const visitId = ended.rows[0]?.id;
  if (visitId === undefined) return;
  await client.query(
    `UPDATE visit_codes SET revoked_at = clock_timestamp() WHERE visit_id = $1 AND revoked_at IS NULL`,
    [visitId],
  );
  await client.query(
    `UPDATE visit_grants SET revoked_at = clock_timestamp() WHERE visit_id = $1 AND revoked_at IS NULL`,
    [visitId],
  );
}

export interface LiveGrant {
  visitId: number;
  tableId: number;
  tableCode: string;
  expiresAt: string;
}

/**
 * The live grant behind a browser's token. A write that relies on it first takes
 * a share lock on the table, so the visit cannot end before the write commits.
 */
export async function findLiveGrant(client: TxClient, token: string | null): Promise<LiveGrant | null> {
  if (!token) return null;
  const res = await client.query(
    `SELECT v.id AS visit_id, v.table_id, t.code, g.expires_at
     FROM visit_grants g
     JOIN table_visits v ON v.id = g.visit_id
     JOIN restaurant_tables t ON t.id = v.table_id
     WHERE g.token_hash = $1
       AND g.revoked_at IS NULL
       AND g.expires_at > clock_timestamp()
       AND v.ended_at IS NULL
       AND t.active`,
    [hashGrantToken(token)],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    visitId: Number(row.visit_id),
    tableId: Number(row.table_id),
    tableCode: String(row.code),
    expiresAt: (row.expires_at as Date).toISOString(),
  };
}

export async function getVisitGrant(token: string | null, tableCode: unknown): Promise<VisitGrantDto | null> {
  const wanted = normalizeTableCode(tableCode);
  if (!wanted || !token) return null;
  const grant = await findLiveGrant(db(), token);
  if (!grant || grant.tableCode.toUpperCase() !== wanted) return null;
  return { tableCode: grant.tableCode, expiresAt: grant.expiresAt };
}

/**
 * Exchanges a code for a grant. Null when it is refused, without the reason: a
 * guest must not learn which tables exist or are open. Throws RATE_LIMITED once
 * the current code has had too many wrong tries; staff then issue a new one.
 */
export async function redeemVisitCode(
  input: RedeemVisitCodeRequest,
): Promise<{ grant: VisitGrantDto; token: string } | null> {
  const tableCode = normalizeTableCode(input.tableCode);
  const code = normalizeVisitCode(input.code);
  if (!tableCode || !code) return null;

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    // Lock first and read the code in a second statement, which then sees a
    // release or a replaced code that this one waited for.
    const tableRes = await client.query<{ id: number; code: string }>(
      `SELECT id, code FROM restaurant_tables
       WHERE UPPER(code) = $1 AND active = TRUE
       LIMIT 1
       FOR SHARE`,
      [tableCode],
    );
    const table = tableRes.rows[0];
    const codeRes = await client.query<{ id: number; visit_id: number; code_hash: string }>(
      `SELECT c.id, c.visit_id, c.code_hash
       FROM visit_codes c
       JOIN table_visits v ON v.id = c.visit_id
       WHERE v.table_id = $1 AND v.ended_at IS NULL
         AND c.revoked_at IS NULL AND c.expires_at > clock_timestamp()`,
      [table?.id ?? null],
    );
    const current = codeRes.rows[0];
    if (!table || !current) {
      await client.query('ROLLBACK');
      return null;
    }
    // Counted per issued code and only when wrong, so a new code starts afresh
    // and a large party uses nothing up. Nothing is awaited between the check
    // and the count, so parallel guesses cannot pass the limit together.
    const codeKey = String(current.id);
    if (!hasRateLimitRoom('visit-code', codeKey, MAX_WRONG_CODE_TRIES, WRONG_CODE_WINDOW_MS)) {
      throw new VisitServiceError(429, 'Too many code attempts. Please try again later.', 'RATE_LIMITED');
    }
    const matches = timingSafeEqual(
      Buffer.from(hashVisitCode(current.visit_id, code), 'hex'),
      Buffer.from(current.code_hash, 'hex'),
    );
    if (!matches) {
      checkRateLimit('visit-code', codeKey, MAX_WRONG_CODE_TRIES, WRONG_CODE_WINDOW_MS);
      await client.query('ROLLBACK');
      return null;
    }

    const token = randomBytes(32).toString('base64url');
    const grantRes = await client.query<{ expires_at: Date }>(
      `INSERT INTO visit_grants (visit_id, token_hash, expires_at)
       VALUES ($1, $2, clock_timestamp() + make_interval(hours => $3::int))
       RETURNING expires_at`,
      [current.visit_id, hashGrantToken(token), GRANT_TTL_HOURS],
    );
    await client.query('COMMIT');
    return {
      grant: { tableCode: table.code, expiresAt: grantRes.rows[0].expires_at.toISOString() },
      token,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
