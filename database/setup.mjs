/**
 * Apply the legacy compatibility schema and every Drizzle migration.
 *
 *   npm run db:setup
 *
 * Safe to re-run: every statement in schema.sql is IF NOT EXISTS.
 */

import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const here = dirname(fileURLToPath(import.meta.url));

async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set (copy .env.example to .env first)');
  }

  const legacySql = await readFile(join(here, 'schema.sql'), 'utf8');
  const pool = new pg.Pool({
    connectionString,
    ssl: databaseSsl(),
  });

  try {
    // The compatibility route still reads these tables during the transition.
    await pool.query(legacySql);
    await migrate(drizzle(pool), { migrationsFolder: join(here, '..', 'drizzle') });
    console.log('Database ready: legacy compatibility tables and configurable RAG schema applied.');
  } finally {
    await pool.end();
  }
}

function databaseSsl() {
  const value = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (value === 'true' || value === 'require') return { rejectUnauthorized: true };
  if (value === 'no-verify') return { rejectUnauthorized: false };
  return false;
}

main().catch((error) => {
  console.error('Setup failed:', error.message);
  console.error('\nIf the error mentions "vector", install pgvector first:');
  console.error('  https://github.com/pgvector/pgvector#installation');
  process.exit(1);
});
