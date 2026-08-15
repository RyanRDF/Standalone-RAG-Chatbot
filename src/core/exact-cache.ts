import pool from '@/core/db';
import { sha256 } from '@/server/secrets';

export function normalizedExactQuestion(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function exactCacheKey(input: {
  question: string;
  locale: string;
  configurationVersion: number;
  generationId: string;
  answerProfileKey: string;
  pipelineVersion: string;
}): string {
  return sha256(
    JSON.stringify([
      normalizedExactQuestion(input.question),
      input.locale,
      input.configurationVersion,
      input.generationId,
      input.answerProfileKey,
      input.pipelineVersion,
    ])
  );
}

export async function readExactCache<T>(key: string): Promise<T | null> {
  const { rows } = await pool.query<{ payload: T }>(
    `UPDATE response_cache_v2
        SET hit_count = hit_count + 1
      WHERE cache_key = $1 AND expires_at > NOW()
      RETURNING payload`,
    [key]
  );
  return rows[0]?.payload ?? null;
}

export async function writeExactCache(key: string, payload: unknown, ttlHours: number): Promise<void> {
  await pool.query(
    `INSERT INTO response_cache_v2 (cache_key, payload, expires_at)
     VALUES ($1, $2::jsonb, NOW() + ($3 * INTERVAL '1 hour'))
     ON CONFLICT (cache_key) DO UPDATE
       SET payload = EXCLUDED.payload, expires_at = EXCLUDED.expires_at`,
    [key, JSON.stringify(payload), ttlHours]
  );
}
