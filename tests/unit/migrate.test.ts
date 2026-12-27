import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { migrationOrder, pending, runtimeRoleSpec } from '../../scripts/migrate.mjs';

describe('migration order', () => {
  it('applies files by name and skips what is not a migration', () => {
    expect(migrationOrder(['0010_later.sql', 'README.md', '0002_accounts.sql', '0001_start.sql', 'notes.sql'])).toEqual([
      '0001_start.sql',
      '0002_accounts.sql',
      '0010_later.sql',
    ]);
  });

  it('leaves out what was applied, keeping the order', () => {
    expect(pending(['0001_start.sql', '0002_accounts.sql', '0003_items.sql'], ['0001_start.sql'])).toEqual([
      '0002_accounts.sql',
      '0003_items.sql',
    ]);
    expect(pending(['0001_start.sql'], ['0001_start.sql'])).toEqual([]);
  });
});

function buildConn(user: string, secret: string) {
  const u = new URL('postgres://db:5432/app');
  u.username = user;
  u.password = secret;
  return u.toString();
}

describe('runtime role specification', () => {
  it('extracts a distinct runtime role when MIGRATION_DATABASE_URL is set', () => {
    const token = randomBytes(16).toString('hex');
    const spec = runtimeRoleSpec(buildConn('app_runtime', token), buildConn('app', token));
    expect(spec).toEqual({ role: 'app_runtime', password: token, database: 'app' });
  });

  it('returns null when runtime and migration roles match or migration url is absent', () => {
    const token = randomBytes(16).toString('hex');
    expect(runtimeRoleSpec(buildConn('app', token), buildConn('app', token))).toBeNull();
    expect(runtimeRoleSpec(buildConn('app_runtime', token), undefined)).toBeNull();
  });
});
