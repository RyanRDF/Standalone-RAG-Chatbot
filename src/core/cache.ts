/**
 * Semantic cache — the single biggest cost saver in the pipeline.
 *
 * A cache hit answers the visitor with zero API calls. Three lookup layers, in
 * increasing order of cost:
 *
 *   1. in-memory map, keyed on the normalized question — free, per-process
 *   2. Postgres, same key — one cheap query, survives restarts
 *   3. Postgres, cosine similarity on the question's embedding — one embedding
 *      call, catches paraphrases the key misses
 *
 * The key is the question with filler words removed and the rest sorted, so
 * "Berapa jam buka?" and "Jam buka berapa?" collide on purpose. Question words
 * and negations are deliberately *not* filler: "kapan dokter praktik" and
 * "dimana dokter praktik" must not collide, or the second visitor gets an
 * answer to someone else's question.
 *
 * Frequency gate
 * --------------
 * With CACHE_MIN_FREQUENCY above 1 an entry is stored but not served until it
 * has been asked that many times, so one-off questions never displace common
 * ones. The count resets when the entry expires.
 */

import pool from '@/core/db';
import { CONFIG } from '@/core/config';
import { detectLanguage } from '@/core/language';
import { toVectorLiteral, type Embedder } from '@/core/embeddings';

/** Filler words dropped from cache keys. Intent-carrying words stay. */
const FILLER_WORDS = new Set([
  // Indonesian
  'dan', 'di', 'ke', 'dari', 'yang', 'untuk', 'dengan', 'pada', 'ini', 'itu',
  'adalah', 'akan', 'atau', 'juga', 'bisa', 'ada', 'saya', 'kami', 'kita',
  'apa', 'apakah', 'boleh', 'harus', 'perlu', 'mau', 'ingin', 'tolong',
  'mohon', 'ya', 'dong', 'deh', 'sih', 'kok', 'lah', 'kah', 'pun',
  // English
  'the', 'is', 'a', 'an', 'and', 'or', 'in', 'to', 'for', 'of', 'what', 'can',
  'do', 'does', 'please', 'are', 'was', 'were', 'be', 'been', 'am', 'it',
  'its', 'this', 'that', 'you', 'your', 'we', 'they', 'my', 'me', 'at', 'on',
  'with', 'from', 'about', 'have', 'has', 'had', 'will', 'would', 'there',
  'here', 'thank', 'thanks', 'hello', 'hi', 'halo', 'hai',
]);

interface MemoryEntry {
  response: string;
  expiresAtMs: number;
}

/** Only holds entries that are past the frequency gate and servable. */
const memoryCache = new Map<string, MemoryEntry>();

/**
 * Build the cache key for a question.
 *
 * Lowercase, strip punctuation, drop filler, sort what remains, prefix with the
 * detected language so the same question in two languages gets two keys.
 *
 *   "Berapa jam buka RS?"  ->  "id:berapa buka jam rs"
 *   "Jam buka RS berapa?"  ->  "id:berapa buka jam rs"   (same key)
 *   "Kapan dokter praktik" ->  "id:dokter kapan praktik"
 *   "Dimana dokter praktik"->  "id:dimana dokter praktik" (different)
 */
export function normalizeQuestion(message: string): string {
  const tokens = message
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .split(/\s+/)
    .filter((word) => word.length >= 2 && !FILLER_WORDS.has(word))
    .sort();

  if (tokens.length === 0) return '';

  return `${detectLanguage(message)}:${tokens.join(' ')}`;
}

/**
 * Look for a cached answer to `message`.
 *
 * @param embed request-scoped embedder; the vector it produces here is reused
 *   by retrieval and by the eventual cache write, so a miss costs one embedding
 *   call, not three.
 * @returns the cached answer, or `null` on a miss.
 */
export async function lookupCachedResponse(
  message: string,
  embed: Embedder
): Promise<string | null> {
  const key = normalizeQuestion(message);
  if (!key) return null;

  // Layer 1: memory.
  const cached = memoryCache.get(key);
  if (cached) {
    if (Date.now() < cached.expiresAtMs) {
      console.log(`[cache] memory hit: ${key}`);
      countHit(key);
      return cached.response;
    }
    memoryCache.delete(key);
  }

  const { minFrequency, similarityThreshold } = CONFIG.cache;

  // Layer 2: exact key in Postgres.
  try {
    const { rows } = await pool.query<{ response: string; expires_at: Date }>(
      `SELECT response, expires_at
         FROM chatbot_cache
        WHERE cache_key = $1 AND expires_at > NOW() AND ask_count >= $2`,
      [key, minFrequency]
    );

    if (rows.length > 0) {
      console.log(`[cache] key hit: ${key}`);
      // Promote with the row's REMAINING lifetime, never a fresh full TTL —
      // otherwise a nearly-expired answer lives on in memory.
      rememberInMemory(key, rows[0].response, rows[0].expires_at.getTime());
      countHit(key);
      return rows[0].response;
    }
  } catch (error) {
    console.error('[cache] key lookup failed (ignored):', error);
    return null; // the database is down; skip the vector query too
  }

  // Layer 3: nearest cached question by cosine similarity.
  try {
    const vector = await embed(message, 'cache-embedding');
    const { rows } = await pool.query<{
      cache_key: string;
      response: string;
      expires_at: Date;
      similarity: number;
    }>(
      `SELECT cache_key, response, expires_at,
              1 - (embedding <=> $1::vector) AS similarity
         FROM chatbot_cache
        WHERE embedding IS NOT NULL AND expires_at > NOW() AND ask_count >= $2
        ORDER BY embedding <=> $1::vector
        LIMIT 1`,
      [toVectorLiteral(vector), minFrequency]
    );

    const nearest = rows[0];
    if (nearest && nearest.similarity >= similarityThreshold) {
      console.log(
        `[cache] similar hit (${nearest.similarity.toFixed(3)}): ${key} ~ ${nearest.cache_key}`
      );
      rememberInMemory(key, nearest.response, nearest.expires_at.getTime());
      countHit(nearest.cache_key);
      return nearest.response;
    }

    console.log(
      `[cache] miss: ${key}` +
        (nearest ? ` (nearest ${nearest.similarity.toFixed(3)})` : '')
    );
  } catch (error) {
    console.error('[cache] similarity lookup failed (ignored):', error);
  }

  return null;
}

/**
 * Store an answer, or count another ask against an equivalent question.
 *
 * When an existing entry is close enough in meaning, its `ask_count` is
 * incremented instead of inserting a near-duplicate row — so paraphrases push
 * the same question through the frequency gate together.
 */
export async function storeCachedResponse(
  message: string,
  response: string,
  embed: Embedder
): Promise<void> {
  const key = normalizeQuestion(message);
  if (!key || !response) return;

  const { minFrequency, ttlHours, similarityThreshold } = CONFIG.cache;
  const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);

  // Already computed during lookup for this request, so this is free.
  let vector: number[] | null = null;
  try {
    vector = await embed(message, 'cache-embedding');
  } catch (error) {
    console.error('[cache] embed on write failed, storing without vector:', error);
  }

  try {
    const askCount = vector
      ? await upsertNearOrExact(key, message, response, vector, expiresAt, similarityThreshold)
      : await upsertExact(key, message, response, null, expiresAt);

    if (askCount >= minFrequency) {
      rememberInMemory(key, response, expiresAt.getTime());
    } else {
      console.log(`[cache] stored, not servable yet (${askCount}/${minFrequency}): ${key}`);
      memoryCache.delete(key);
    }
  } catch (error) {
    console.error('[cache] write failed (ignored):', error);
    // Without the database we cannot count asks across requests, so only fall
    // back to memory when the gate is effectively off.
    if (minFrequency <= 1) {
      rememberInMemory(key, response, expiresAt.getTime());
    }
  }
}

/** Count this ask against a semantically equal entry, or insert/update by key. */
async function upsertNearOrExact(
  key: string,
  question: string,
  response: string,
  vector: number[],
  expiresAt: Date,
  similarityThreshold: number
): Promise<number> {
  const { rows } = await pool.query<{ cache_key: string; similarity: number }>(
    `SELECT cache_key, 1 - (embedding <=> $1::vector) AS similarity
       FROM chatbot_cache
      WHERE embedding IS NOT NULL AND expires_at > NOW()
      ORDER BY embedding <=> $1::vector
      LIMIT 1`,
    [toVectorLiteral(vector)]
  );

  const nearest = rows[0];
  if (nearest && nearest.similarity >= similarityThreshold) {
    const updated = await pool.query<{ ask_count: number }>(
      `UPDATE chatbot_cache
          SET ask_count = ask_count + 1,
              response = $2,
              original_question = $3,
              expires_at = $4
        WHERE cache_key = $1
        RETURNING ask_count`,
      [nearest.cache_key, response, question, expiresAt]
    );
    return updated.rows[0]?.ask_count ?? 1;
  }

  return upsertExact(key, question, response, vector, expiresAt);
}

/**
 * Insert the entry, or bump it if the key already exists. An expired row is
 * reset to ask_count = 1: the frequency gate has to be earned again.
 */
async function upsertExact(
  key: string,
  question: string,
  response: string,
  vector: number[] | null,
  expiresAt: Date
): Promise<number> {
  const { rows } = await pool.query<{ ask_count: number }>(
    `INSERT INTO chatbot_cache (cache_key, original_question, response, ask_count, expires_at, embedding)
     VALUES ($1, $2, $3, 1, $4, $5::vector)
     ON CONFLICT (cache_key) DO UPDATE
        SET response = $3,
            original_question = $2,
            ask_count = CASE WHEN chatbot_cache.expires_at > NOW()
                             THEN chatbot_cache.ask_count + 1
                             ELSE 1 END,
            expires_at = $4,
            embedding = COALESCE($5::vector, chatbot_cache.embedding)
     RETURNING ask_count`,
    [key, question, response, expiresAt, vector ? toVectorLiteral(vector) : null]
  );

  return rows[0]?.ask_count ?? 1;
}

/** Fire-and-forget hit counter. A failure here must never turn a hit into a miss. */
function countHit(cacheKey: string): void {
  pool
    .query('UPDATE chatbot_cache SET hit_count = hit_count + 1 WHERE cache_key = $1', [cacheKey])
    .catch(() => {
      /* statistics only */
    });
}

/** Add to the memory layer, evicting the oldest entry when full. */
function rememberInMemory(key: string, response: string, expiresAtMs: number): void {
  if (memoryCache.size >= CONFIG.cache.maxMemoryEntries) {
    const oldest = memoryCache.keys().next().value;
    if (oldest !== undefined) memoryCache.delete(oldest);
  }
  memoryCache.set(key, { response, expiresAtMs });
}

/**
 * Drop one cached answer from both layers.
 *
 * Used when an unanswered question is promoted into the knowledge base, so the
 * old "I don't have that information" reply is not served afterwards. Matching
 * is by exact key: a paraphrase stored under a different key survives. Use
 * {@link clearCache} after a large knowledge-base change.
 */
export async function invalidateCachedResponse(cacheKey: string): Promise<void> {
  if (!cacheKey) return;

  memoryCache.delete(cacheKey);
  try {
    await pool.query('DELETE FROM chatbot_cache WHERE cache_key = $1', [cacheKey]);
    console.log(`[cache] invalidated: ${cacheKey}`);
  } catch (error) {
    console.error('[cache] invalidation failed (ignored):', error);
  }
}

/** Empty both layers. Returns the number of rows removed. */
export async function clearCache(): Promise<number> {
  memoryCache.clear();
  const result = await pool.query('DELETE FROM chatbot_cache');
  return result.rowCount ?? 0;
}

export interface CacheStats {
  /** Every row, including pending and expired ones. */
  totalEntries: number;
  /** Live and past the frequency gate — these get served. */
  activeEntries: number;
  /** Live but still collecting asks. */
  pendingEntries: number;
  expiredEntries: number;
  memoryEntries: number;
  config: {
    ttlHours: number;
    minFrequency: number;
    similarityThreshold: number;
  };
  topEntries: Array<{
    cacheKey: string;
    question: string;
    hitCount: number;
    askCount: number;
    expiresAt: string;
  }>;
}

/** Numbers for the dashboard's cache page. */
export async function getCacheStats(): Promise<CacheStats> {
  const { minFrequency, ttlHours, similarityThreshold } = CONFIG.cache;

  const totals = await pool.query<{
    total: number;
    active: number;
    pending: number;
    expired: number;
  }>(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE expires_at > NOW() AND ask_count >= $1)::int AS active,
            COUNT(*) FILTER (WHERE expires_at > NOW() AND ask_count <  $1)::int AS pending,
            COUNT(*) FILTER (WHERE expires_at <= NOW())::int AS expired
       FROM chatbot_cache`,
    [minFrequency]
  );

  const top = await pool.query<{
    cache_key: string;
    original_question: string;
    hit_count: number;
    ask_count: number;
    expires_at: Date;
  }>(
    `SELECT cache_key, original_question, hit_count, ask_count, expires_at
       FROM chatbot_cache
      ORDER BY hit_count DESC, ask_count DESC
      LIMIT 10`
  );

  const counts = totals.rows[0] ?? { total: 0, active: 0, pending: 0, expired: 0 };

  return {
    totalEntries: counts.total,
    activeEntries: counts.active,
    pendingEntries: counts.pending,
    expiredEntries: counts.expired,
    memoryEntries: memoryCache.size,
    config: { ttlHours, minFrequency, similarityThreshold },
    topEntries: top.rows.map((row) => ({
      cacheKey: row.cache_key,
      question: row.original_question,
      hitCount: row.hit_count,
      askCount: row.ask_count,
      expiresAt: row.expires_at.toISOString(),
    })),
  };
}
