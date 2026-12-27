// Fills a preview with its demo data (scripts/demo-data.mjs) in one
// transaction. UstaWork runs it on previews only, after migrate:
//   node scripts/demo.mjs
// It is idempotent: a second run changes nothing.
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { demoData } from './demo-data.mjs';

export async function demo(client) {
  await client.query('BEGIN');
  try {
    await demoData(client, {});
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function main() {
  const connectionString = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!connectionString) {
    console.error('Missing required environment value: DATABASE_URL');
    process.exit(1);
  }
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    await demo(client);
    console.log('demo data is in place');
  } catch (error) {
    console.error(`demo failed: ${error?.code ?? 'error'}`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
