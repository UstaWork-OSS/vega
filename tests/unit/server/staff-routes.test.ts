import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET as listStaffRoute, POST as createStaffRoute } from '@/app/api/admin/staff/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as setupRoute } from '@/app/api/auth/setup/route';
import { db } from '@/lib/db';
import { DEFAULT_MAX_BODY_BYTES } from '@/lib/server/http';
import { announceStaffSetup } from '@/lib/server/staff-setup';
import { migrate } from '../../../scripts/migrate.mjs';

// Runs against a real PostgreSQL when TEST_DATABASE_URL names one, in a schema
// of its own that is dropped at the end.
const baseUrl = process.env.TEST_DATABASE_URL;
const schema = `vega_test_${randomBytes(6).toString('hex')}`;
const password = randomBytes(12).toString('hex');
const origin = 'https://vega.example';
const operatorCode = randomBytes(16).toString('hex');
const consoleMethods = ['log', 'info', 'warn', 'error', 'debug'] as const;

function request(path: string, body?: unknown, headers: Record<string, string> = {}): Request {
  return new Request(`${origin}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { origin, ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function sessionOf(response: Response): string {
  return (response.headers.get('set-cookie') ?? '').split(';')[0];
}

describe.skipIf(!baseUrl)('staff account routes against PostgreSQL', () => {
  const owner = { name: 'Owner', email: 'owner@vega.example', password };
  const cook = { name: 'Cook', email: 'cook@vega.example', password, role: 'admin' };
  let client: pg.Client;
  let ownerCookie = '';
  const logged: string[] = [];

  const setup = (body: unknown, headers?: Record<string, string>) =>
    setupRoute(request('/api/auth/setup', body, headers));
  const createStaff = (body: unknown, headers?: Record<string, string>) =>
    createStaffRoute(request('/api/admin/staff', body, headers));
  const listStaff = (cookie?: string) =>
    listStaffRoute(request('/api/admin/staff', undefined, cookie ? { cookie } : {}));

  beforeAll(async () => {
    const url = new URL(baseUrl ?? '');
    url.searchParams.set('options', `-c search_path=${schema}`);
    vi.stubEnv('DATABASE_URL', url.href);
    vi.stubEnv('APP_URL', origin);
    vi.stubEnv('APP_SECRET', randomBytes(32).toString('hex'));
    vi.stubEnv('OWNER_SETUP_CODE', operatorCode);
    for (const method of consoleMethods) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    }
    client = new pg.Client({ connectionString: url.href });
    await client.connect();
    await client.query(`CREATE SCHEMA ${schema}`);
    await migrate(client);
  }, 30_000);

  afterAll(async () => {
    await db().end();
    await client.query(`DROP SCHEMA ${schema} CASCADE`);
    await client.end();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('logs the setup status at start without the code', async () => {
    await announceStaffSetup();
    await announceStaffSetup();
    expect(logged).toEqual([expect.stringContaining('Owner setup is open')]);
  });

  it('refuses every setup while the operator supplied no usable code', async () => {
    for (const unusable of ['', operatorCode.slice(0, 15)]) {
      vi.stubEnv('OWNER_SETUP_CODE', unusable);
      const response = await setup({ ...owner, setupCode: unusable });
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ code: 'SETUP_UNAVAILABLE' });
    }
    vi.stubEnv('OWNER_SETUP_CODE', operatorCode);
    expect((await client.query('SELECT id FROM staff_users')).rows).toHaveLength(0);
  });

  it('refuses a setup from another origin, an oversized one and a wrong code', async () => {
    const setupCode = operatorCode;
    expect((await setup({ ...owner, setupCode }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await setup({ ...owner, setupCode: 'x'.repeat(DEFAULT_MAX_BODY_BYTES) })).status).toBe(413);
    const wrong = await setup({ ...owner, setupCode: 'wrong' });
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toMatchObject({ code: 'INVALID_SETUP_CODE' });
    expect((await client.query('SELECT id FROM staff_users')).rows).toHaveLength(0);
  });

  it('signs the first owner in as admin, whatever role the body names', async () => {
    const response = await setup({ ...owner, setupCode: operatorCode, role: 'kitchen' });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ user: { email: owner.email, role: 'admin' } });
    const cookie = response.headers.get('set-cookie') ?? '';
    for (const flag of ['HttpOnly', 'SameSite=Lax', 'Secure']) expect(cookie).toContain(flag);
    ownerCookie = sessionOf(response);
    expect((await listStaff(ownerCookie)).status).toBe(200);

    const again = await setup({ ...owner, email: 'b@vega.example', setupCode: operatorCode });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ code: 'SETUP_CLOSED' });
  });

  it('lets only an admin create and list staff', async () => {
    expect((await listStaff()).status).toBe(401);
    expect((await createStaff(cook)).status).toBe(401);
    const cookie = ownerCookie;
    expect((await createStaff(cook, { cookie, origin: 'https://evil.example' })).status).toBe(403);
    expect((await createStaff({ ...cook, password: password.slice(0, 4) }, { cookie })).status).toBe(400);

    const created = await createStaff(cook, { cookie });
    expect(created.status).toBe(201);
    const text = await created.text();
    expect(JSON.parse(text)).toMatchObject({ member: { email: cook.email, role: 'kitchen' } });
    expect(text).not.toContain('scrypt');
    expect((await createStaff(cook, { cookie })).status).toBe(409);

    const login = await loginRoute(request('/api/auth/login', { email: cook.email, password }));
    expect(login.status).toBe(200);
    const cookCookie = sessionOf(login);
    expect((await listStaff(cookCookie)).status).toBe(403);
    const attempt = await createStaff({ ...cook, email: 'd@vega.example' }, { cookie: cookCookie });
    expect(attempt.status).toBe(403);
    expect((await client.query('SELECT id FROM staff_users')).rows).toHaveLength(2);
  });

  it('limits repeated setup attempts', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) statuses.push((await setup({ setupCode: 'wrong' })).status);
    expect(statuses[0]).toBe(409);
    expect(statuses.at(-1)).toBe(429);
  });

  it('never wrote the setup code to any console output', () => {
    const output = logged.join('\n').toLowerCase();
    expect(output).not.toContain(operatorCode);
    expect(output).not.toContain(operatorCode.slice(0, 15));
  });
});
