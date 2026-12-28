import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';
import { vi } from 'vitest';
import type { StaffRole, StaffUserDto } from '@/lib/contract';
import { db } from '@/lib/db';
import { hashPassword, openSessionInTx, SESSION_COOKIE_NAME } from '@/lib/server/auth';
import { migrate } from '../../../scripts/migrate.mjs';

export const testDatabaseUrl = process.env.TEST_DATABASE_URL;

const origin = 'https://vega.example';

/** A migrated schema of its own in the test database, used by db() as well. */
export async function openTestDatabase(): Promise<{ client: pg.Client; close: () => Promise<void> }> {
  const schema = `vega_test_${randomBytes(6).toString('hex')}`;
  const url = new URL(testDatabaseUrl ?? '');
  url.searchParams.set('options', `-c search_path=${schema}`);
  vi.stubEnv('DATABASE_URL', url.href);
  vi.stubEnv('APP_URL', origin);
  vi.stubEnv('APP_SECRET', randomBytes(32).toString('hex'));
  vi.stubEnv('TRUSTED_PROXY_HOPS', '1');
  for (const role of ['ADMIN', 'KITCHEN']) {
    vi.stubEnv(`DEMO_${role}_EMAIL`, '');
    vi.stubEnv(`DEMO_${role}_PASSWORD`, '');
  }
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  await client.query(`CREATE SCHEMA ${schema}`);
  await migrate(client);
  return {
    client,
    close: async () => {
      await db().end();
      await client.query(`DROP SCHEMA ${schema} CASCADE`);
      await client.end();
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    },
  };
}

export interface TestStaff {
  user: StaffUserDto;
  password: string;
  cookie: string;
}

/** A staff member who is signed in. */
export async function addStaff(client: pg.Client, role: StaffRole): Promise<TestStaff> {
  const email = `${role}-${randomUUID()}@vega.example`;
  const password = randomBytes(12).toString('hex');
  const res = await client.query<{ id: number }>(
    `INSERT INTO staff_users (email, name, role, password_hash) VALUES ($1, $2, $3, $4) RETURNING id`,
    [email, role, role, hashPassword(password)],
  );
  const user: StaffUserDto = { id: res.rows[0].id, email, name: role, role };
  const { token } = await openSessionInTx(client, user, '', '');
  return { user, password, cookie: `${SESSION_COOKIE_NAME}=${token}` };
}

export function apiRequest(
  path: string,
  options: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
): Request {
  return new Request(`${origin}${path}`, {
    method: options.method ?? 'GET',
    headers: { origin, ...options.headers },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
}

export function withId(id: number): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id: String(id) }) };
}

export async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
