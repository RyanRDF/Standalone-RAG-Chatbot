/**
 * Backfill embeddings for knowledge entries that do not have one yet.
 *
 *   npm run db:embed          # embed rows where embedding IS NULL
 *   npm run db:embed -- --all # re-embed every active row (after a model change)
 *
 * The admin dashboard embeds entries as they are saved, so this script is only
 * needed for rows inserted by other means (SQL import, restored dump) or after
 * switching OPENAI_EMBEDDING_MODEL.
 */

import 'dotenv/config';
import pg from 'pg';

const EMBEDDING_MODEL = process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-3-small';
const EMBEDDING_DIMS = 1536;
const DELAY_MS = 100; // stay under the default requests-per-minute limit

const reembedAll = process.argv.includes('--all');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function embed(text) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');

  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model: EMBEDDING_MODEL, input: text.slice(0, 8000) }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI embeddings API error (${response.status}): ${body.slice(0, 200)}`);
  }

  const data = await response.json();
  const vector = data?.data?.[0]?.embedding;

  if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMS) {
    throw new Error(`Unexpected embedding size: ${vector?.length ?? 'undefined'}`);
  }
  return vector;
}

async function main() {
  const pool = new pg.Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: databaseSsl(),
  });

  console.log(`Model: ${EMBEDDING_MODEL} (${EMBEDDING_DIMS} dims)`);

  const { rows } = await pool.query(
    `SELECT id, title, content
       FROM chatbot_knowledge
      WHERE is_active = TRUE ${reembedAll ? '' : 'AND embedding IS NULL'}
      ORDER BY id`
  );

  if (rows.length === 0) {
    console.log('Nothing to embed — every active entry already has an embedding.');
    await pool.end();
    return;
  }

  console.log(`Embedding ${rows.length} entries...\n`);
  let embedded = 0;
  let failed = 0;

  for (const [index, row] of rows.entries()) {
    const label = `[${index + 1}/${rows.length}] #${row.id} ${row.title.slice(0, 60)}`;
    try {
      const vector = await embed(`${row.title} ${row.content}`);
      await pool.query('UPDATE chatbot_knowledge SET embedding = $1 WHERE id = $2', [
        `[${vector.join(',')}]`,
        row.id,
      ]);
      console.log(`  ok   ${label}`);
      embedded++;
    } catch (error) {
      console.error(`  fail ${label} — ${error.message}`);
      failed++;
    }

    if (index < rows.length - 1) await sleep(DELAY_MS);
  }

  console.log(`\nEmbedded ${embedded}/${rows.length}.`);
  if (failed > 0) console.log(`${failed} failed — re-run to retry them.`);

  await pool.end();
}

function databaseSsl() {
  const value = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (value === 'true' || value === 'require') return { rejectUnauthorized: true };
  if (value === 'no-verify') return { rejectUnauthorized: false };
  return false;
}

main().catch((error) => {
  console.error('Fatal:', error.message);
  process.exit(1);
});
