import { Pool } from 'pg';
import { requireEnv } from './env';

// One pool for the whole process (kept across reloads in development).
const holder = globalThis as unknown as { appPool?: Pool };

export function db(): Pool {
  if (!holder.appPool) {
    const pool = new Pool({
      connectionString: requireEnv('DATABASE_URL'),
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 5_000,
    });
    // A dropped idle connection is replaced on the next query; it must not
    // end the process.
    pool.on('error', () => {});
    holder.appPool = pool;
  }
  return holder.appPool;
}
