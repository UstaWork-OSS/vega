import {
  MAX_STAFF_PASSWORD_LENGTH,
  MIN_STAFF_PASSWORD_LENGTH,
  type CreateKitchenAccountRequest,
  type StaffMemberDto,
  type StaffRole,
  type StaffSetupRequest,
  type StaffUserDto,
} from '@/lib/contract';
import { db } from '@/lib/db';
import { DEMO_ROLES, demoCredentials } from '@/lib/demo';
import { AdminServiceError, isPgCode, requireAdminInTx } from './admin';
import { recordStaffAudit } from './audit';
import { hashPassword, openSessionInTx, verifyPassword, type LoginResult } from './auth';
import { isStaffSetupCode, isStaffSetupOpen } from './staff-setup';

// One lock for every first-owner setup: two at once wait for each other.
const STAFF_SETUP_LOCK = 724_513_902;

interface StaffRow {
  id: number;
  email: string;
  name: string;
  role: StaffRole;
  active: boolean;
  created_at: Date;
}

function mapStaffRow(row: StaffRow): StaffMemberDto {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    active: row.active,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

/** Takes only the name, email and password: a role in the body is ignored. */
function validateAccount(input: CreateKitchenAccountRequest) {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 120) {
    throw new AdminServiceError(400, 'Name must be 1 to 120 characters', 'INVALID_NAME');
  }
  const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AdminServiceError(400, 'A valid email is required', 'INVALID_EMAIL');
  }
  const password = typeof input.password === 'string' ? input.password : '';
  const length = [...password].length;
  if (length < MIN_STAFF_PASSWORD_LENGTH || length > MAX_STAFF_PASSWORD_LENGTH) {
    throw new AdminServiceError(
      400,
      `Password must be ${MIN_STAFF_PASSWORD_LENGTH} to ${MAX_STAFF_PASSWORD_LENGTH} characters`,
      'INVALID_PASSWORD',
    );
  }
  return { name, email, password };
}

function setupClosed(): AdminServiceError {
  return new AdminServiceError(409, 'Setup is closed: a staff account already exists', 'SETUP_CLOSED');
}

/** Creates the first administrator and signs them in, in one transaction. */
export async function createFirstOwner(
  input: StaffSetupRequest,
  ipAddress: string,
  userAgent: string,
): Promise<LoginResult> {
  if (!(await isStaffSetupOpen())) throw setupClosed();
  if (!isStaffSetupCode(input.setupCode)) {
    throw new AdminServiceError(403, 'The setup code is not correct', 'INVALID_SETUP_CODE');
  }
  const account = validateAccount(input);
  const passwordHash = hashPassword(account.password);

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [STAFF_SETUP_LOCK]);
    const existing = await client.query(`SELECT 1 FROM staff_users LIMIT 1`);
    if (existing.rows.length > 0) throw setupClosed();

    const res = await client.query<StaffRow>(
      `INSERT INTO staff_users (email, name, role, password_hash, active)
       VALUES ($1, $2, 'admin', $3, TRUE)
       RETURNING id, email, name, role, active, created_at`,
      [account.email, account.name, passwordHash],
    );
    const { id, email, name, role } = res.rows[0];
    const user: StaffUserDto = { id, email, name, role };
    await recordStaffAudit(client, user, 'create', 'staff', id, email, { role, firstOwner: true });
    const session = await openSessionInTx(client, user, ipAddress, userAgent);
    await client.query('COMMIT');
    return { ok: true, user, ...session };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function listStaff(): Promise<StaffMemberDto[]> {
  const res = await db().query<StaffRow>(
    `SELECT id, email, name, role, active, created_at
     FROM staff_users
     ORDER BY id ASC
     LIMIT 200`,
  );
  return res.rows.map(mapStaffRow);
}

export async function createKitchenAccount(
  input: CreateKitchenAccountRequest,
  actor: StaffUserDto,
): Promise<StaffMemberDto> {
  const account = validateAccount(input);
  const passwordHash = hashPassword(account.password);

  const client = await db().connect();
  try {
    await client.query('BEGIN');
    await requireAdminInTx(client, actor);
    const res = await client.query<StaffRow>(
      `INSERT INTO staff_users (email, name, role, password_hash, active)
       VALUES ($1, $2, 'kitchen', $3, TRUE)
       RETURNING id, email, name, role, active, created_at`,
      [account.email, account.name, passwordHash],
    );
    const member = mapStaffRow(res.rows[0]);
    await recordStaffAudit(client, actor, 'create', 'staff', member.id, member.email, {
      role: member.role,
    });
    await client.query('COMMIT');
    return member;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (isPgCode(err, '23505')) {
      throw new AdminServiceError(409, 'A staff account with this email already exists', 'DUPLICATE_EMAIL');
    }
    throw err;
  } finally {
    client.release();
  }
}

// The last answer for each demo account, by its stored hash: hashing is slow
// on purpose and the sign-in page is public.
const demoHashChecks = new Map<string, { hash: string; matches: boolean }>();

/**
 * True only when every demo account is in the database, active, and still has
 * its demo password, so the sign-in page never offers a login that fails.
 */
export async function demoAccountsAvailable(): Promise<boolean> {
  const accounts = DEMO_ROLES.map(demoCredentials);
  const res = await db().query<{ email: string; role: StaffRole; password_hash: string }>(
    `SELECT email, role, password_hash
     FROM staff_users
     WHERE active = TRUE AND email = ANY($1::text[])`,
    [accounts.map((account) => account.email)],
  );
  return accounts.every((account) => {
    const row = res.rows.find((r) => r.email === account.email && r.role === account.role);
    if (!row) return false;
    const known = demoHashChecks.get(account.email);
    if (known?.hash === row.password_hash) return known.matches;
    const matches = verifyPassword(account.password, row.password_hash);
    demoHashChecks.set(account.email, { hash: row.password_hash, matches });
    return matches;
  });
}
