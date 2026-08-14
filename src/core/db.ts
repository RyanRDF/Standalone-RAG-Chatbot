/**
 * Shared PostgreSQL connection pool.
 *
 * Next.js reloads modules on every edit in development, which would otherwise
 * leak a new pool per reload, so the pool is cached on `globalThis`.
 */

import { Pool } from 'pg';

const globalForPool = globalThis as unknown as { chatbotPool?: Pool };

function sslConfiguration() {
  const value = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (value === 'true' || value === 'require') return { rejectUnauthorized: true };
  if (value === 'no-verify') return { rejectUnauthorized: false };
  return false;
}

const pool =
  globalForPool.chatbotPool ??
  new Pool({
    connectionString:
      process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/chatbot_db',
    ssl: sslConfiguration(),
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPool.chatbotPool = pool;
}

export default pool;
