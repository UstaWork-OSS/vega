import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { hashPassword, loginWithPassword, openSessionInTx } from '@/lib/server/auth';
import { resetRateLimitsForTest } from '@/lib/server/rate-limit';
import { demoData } from '../../../scripts/demo-data.mjs';
import { addStaff, apiRequest, openTestDatabase, testDatabaseUrl } from './test-database';

describe.skipIf(!testDatabaseUrl)('staff access against PostgreSQL', () => {
  const password = randomBytes(12).toString('hex');
  let client: pg.Client;
  let close: () => Promise<void>;

  beforeAll(async () => {
    ({ client, close } = await openTestDatabase());
  }, 30_000);

  afterAll(() => close());

  beforeEach(async () => {
    resetRateLimitsForTest();
    await client.query(`DELETE FROM staff_users`);
    await client.query(`DELETE FROM login_audit`);
  });

  const count = async (table: 'staff_users' | 'staff_sessions' | 'login_audit' | 'restaurant_tables') =>
    (await client.query(`SELECT 1 FROM ${table}`)).rows.length;
  const login = (email: string, ip: string, secret = password) =>
    loginRoute(
      apiRequest('/api/auth/login', {
        method: 'POST',
        headers: { 'x-forwarded-for': ip },
        body: { email, password: secret },
      }),
    );

  it('seeds no staff without a complete pair of values, and still seeds the rest', async () => {
    await demoData(client, {});
    vi.stubEnv('DEMO_ADMIN_EMAIL', 'demo@vega.example');
    vi.stubEnv('DEMO_KITCHEN_PASSWORD', password);
    await demoData(client, {});
    expect(await count('staff_users')).toBe(0);
    expect(await count('restaurant_tables')).toBe(6);

    vi.stubEnv('DEMO_ADMIN_PASSWORD', password);
    await demoData(client, {});
    vi.stubEnv('DEMO_ADMIN_EMAIL', '');
    vi.stubEnv('DEMO_ADMIN_PASSWORD', '');
    vi.stubEnv('DEMO_KITCHEN_PASSWORD', '');
    expect((await client.query(`SELECT email, role FROM staff_users`)).rows).toEqual([
      { email: 'demo@vega.example', role: 'admin' },
    ]);
    expect(await loginWithPassword('demo@vega.example', password, '', '')).toMatchObject({ ok: true });
  });

  it('never resets, promotes or reactivates an account that exists', async () => {
    await client.query(
      `INSERT INTO staff_users (email, name, role, password_hash, active)
       VALUES ('Known@vega.example', 'Known', 'kitchen', $1, FALSE)`,
      [hashPassword(randomBytes(12).toString('hex'))],
    );
    const read = async () => (await client.query(`SELECT * FROM staff_users`)).rows;
    const before = await read();
    await demoData(client, { admin: [{ email: 'known@vega.example', password }] });
    expect(await read()).toEqual(before);
  });

  it('disables the two old demo accounts and ends only their sessions', async () => {
    const other = await addStaff(client, 'admin');
    for (const [email, role] of [
      ['admin@vega.local', 'admin'],
      ['kitchen@vega.local', 'kitchen'],
    ]) {
      const res = await client.query<{ id: number }>(
        `INSERT INTO staff_users (email, name, role, password_hash) VALUES ($1, 'Demo', $2, $3) RETURNING id`,
        [email, role, hashPassword(password)],
      );
      await openSessionInTx(client, { id: res.rows[0].id, email }, '', '');
    }
    const sql = readFileSync(join(process.cwd(), 'db/migrations/0008_visit_grants.sql'), 'utf8');
    await client.query(sql.slice(0, sql.indexOf('CREATE TABLE')));

    const active = await client.query(`SELECT id FROM staff_users WHERE active`);
    expect(active.rows).toEqual([{ id: other.user.id }]);
    const sessions = await client.query(`SELECT staff_user_id FROM staff_sessions`);
    expect(sessions.rows).toEqual([{ staff_user_id: other.user.id }]);
    expect((await login('admin@vega.local', '10.2.0.1')).status).toBe(401);
  });

  it('refuses an oversized email before storing or counting it, but counts the address', async () => {
    const domain = '@vega.example';
    const longest = `${'x'.repeat(254 - domain.length)}${domain}`;
    expect((await login(longest, '10.3.0.1')).status).toBe(401);
    expect(await count('login_audit')).toBe(1);

    for (let i = 0; i < 11; i += 1) {
      const response = await login(`x${longest}`, `10.4.0.${i}`);
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'INVALID_EMAIL' });
    }
    for (let i = 0; i < 30; i += 1) expect((await login(`x${longest}`, '10.5.0.1')).status).toBe(400);
    expect((await login(`x${longest}`, '10.5.0.1')).status).toBe(429);
    expect(await count('login_audit')).toBe(1);
  });

  it('stores a session and its sign-in record together or not at all', async () => {
    const staff = await addStaff(client, 'admin');
    await client.query(`DELETE FROM staff_sessions`);
    await client.query(`DELETE FROM login_audit`);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await client.query(`ALTER TABLE login_audit ADD CONSTRAINT refuse_success CHECK (NOT success)`);
    const failed = await login(staff.user.email, '10.6.0.1', staff.password);
    await client.query(`ALTER TABLE login_audit DROP CONSTRAINT refuse_success`);
    errors.mockRestore();
    expect(failed.status).toBe(500);
    expect(await count('staff_sessions')).toBe(0);

    const response = await login(staff.user.email, '10.6.0.1', staff.password);
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toContain('vega_session=');
    expect(await count('staff_sessions')).toBe(1);
    expect(await count('login_audit')).toBe(1);
  });
});
