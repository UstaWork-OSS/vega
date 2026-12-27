// Applies db/migrations/*.sql in name order, each file in its own
// transaction, and records it in schema_migrations. A second run changes
// nothing. Run by UstaWork on every start and every release:
//   node scripts/migrate.mjs
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = path.join(here, '..', 'db', 'migrations');

// One lock for every migrate run against this database: two runs at once
// wait for each other instead of applying a file twice.
export const MIGRATE_LOCK = 724_513_901;

const NAME = /^\d{4}_[a-z0-9_]+\.sql$/;
const ROLE_NAME = /^[a-z_][a-z0-9_]{0,62}$/;

/** The migration files of a directory listing, in the order they apply. */
export function migrationOrder(names) {
  return names.filter((name) => NAME.test(name)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** The files not applied yet, in order. */
export function pending(files, applied) {
  const done = new Set(applied);
  return files.filter((name) => !done.has(name));
}

/**
 * Extracts the least-privilege runtime role specification when DATABASE_URL
 * connects as a distinct non-owner role from MIGRATION_DATABASE_URL.
 */
export function runtimeRoleSpec(databaseUrl, migrationUrl) {
  if (!databaseUrl || !migrationUrl) {
    return null;
  }
  const runtime = new URL(databaseUrl);
  const owner = new URL(migrationUrl);
  const role = decodeURIComponent(runtime.username || '');
  const ownerRole = decodeURIComponent(owner.username || '');
  const password = decodeURIComponent(runtime.password || '');
  const database = decodeURIComponent(runtime.pathname.replace(/^\//, ''));
  if (!role || role === ownerRole || !ROLE_NAME.test(role) || !ROLE_NAME.test(database) || !password) {
    return null;
  }
  return { role, password, database };
}

/** Ensures the non-superuser, NOBYPASSRLS runtime role exists and matches its password. */
export async function ensureRuntimeRole(client, spec) {
  if (!spec) {
    return;
  }
  await client.query(
    `DO $$
     BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${spec.role}') THEN
         CREATE ROLE "${spec.role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
       ELSE
         ALTER ROLE "${spec.role}" LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
       END IF;
     END $$`,
  );
  const { rows } = await client.query('SELECT format(\'ALTER ROLE %I WITH PASSWORD %L\', $1::text, $2::text) AS stmt', [
    spec.role,
    spec.password,
  ]);
  await client.query(rows[0].stmt);
}

/** Grants least-privilege DML on public schema tables/sequences to the runtime role. */
export async function grantRuntimePrivileges(client, spec) {
  if (!spec) {
    return;
  }
  const role = `"${spec.role}"`;
  const db = `"${spec.database}"`;
  await client.query(`GRANT CONNECT ON DATABASE ${db} TO ${role}`);
  await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${role}`);
  await client.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${role}`);
  await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${role}`);
  await client.query(`ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO ${role}`);
  await client.query(`REVOKE ALL ON TABLE schema_migrations FROM ${role}`);
}

export async function migrate(client, dir = MIGRATIONS_DIR, roleSpec = null) {
  await client.query('SELECT pg_advisory_lock($1)', [MIGRATE_LOCK]);
  try {
    await ensureRuntimeRole(client, roleSpec);
    await client.query(
      'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const files = pending(migrationOrder(await readdir(dir)), rows.map((row) => row.name));
    for (const name of files) {
      const sql = await readFile(path.join(dir, name), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`migration ${name} failed: ${error.code ?? 'error'}`, { cause: error });
      }
    }
    await grantRuntimePrivileges(client, roleSpec);
    return files;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATE_LOCK]).catch(() => {});
  }
}

async function main() {
  const connectionString = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('Missing required environment value: MIGRATION_DATABASE_URL or DATABASE_URL');
    process.exit(1);
  }
  const roleSpec = runtimeRoleSpec(process.env.DATABASE_URL, process.env.MIGRATION_DATABASE_URL);
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    const applied = await migrate(client, MIGRATIONS_DIR, roleSpec);
    console.log(applied.length ? `applied ${applied.join(', ')}` : 'nothing to apply');
  } catch (error) {
    // The file name and the database's error code, never a value.
    console.error(error instanceof Error ? error.message : 'migrate failed');
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
