import 'dotenv/config';
import { setTimeout as delay } from 'node:timers/promises';
import pool from '@/core/db';
import { processNextJob } from '@/worker/processor';
import { purgeExpiredConversations } from '@/core/conversations';
import { log } from '@/server/logger';

const once = process.argv.includes('--once');

async function main() {
  log('info', 'worker.started', { mode: once ? 'single-job' : 'continuous' });
  let nextMaintenance = 0;
  do {
    if (Date.now() >= nextMaintenance) {
      await runMaintenance();
      nextMaintenance = Date.now() + 60 * 60 * 1000;
    }
    const processed = await processNextJob();
    if (once) break;
    if (!processed) await delay(2_000);
  } while (true);
}

async function runMaintenance() {
  const expiredConversations = await purgeExpiredConversations();
  const cache = await pool.query(`DELETE FROM response_cache_v2 WHERE expires_at <= NOW()`);
  await pool.query(`DELETE FROM rate_counters WHERE window_start < NOW() - INTERVAL '1 day'`);
  log('info', 'worker.maintenance', { expiredConversations, expiredCacheEntries: cache.rowCount ?? 0 });
}

main()
  .catch((error) => {
    log('error', 'worker.fatal', { error: error instanceof Error ? error.message : String(error) });
    process.exitCode = 1;
  })
  .finally(() => pool.end());
