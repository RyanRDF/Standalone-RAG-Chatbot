import 'dotenv/config';
import pool from '@/core/db';

async function main() {
  const exists = await pool.query<{ exists: boolean }>(`SELECT to_regclass('public.chatbot_knowledge') IS NOT NULL AS exists`);
  if (!exists.rows[0]?.exists) { console.log('No legacy chatbot_knowledge table was found.'); return; }
  const legacy = await pool.query<{ id:number; title:string; content:string; category:string|null; is_active:boolean }>(
    `SELECT id, title, content, category, is_active FROM chatbot_knowledge ORDER BY id`
  );
  let imported = 0;
  for (const row of legacy.rows) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const duplicate = await client.query(`SELECT 1 FROM source_versions WHERE parser_metadata->>'legacyKnowledgeId' = $1 LIMIT 1`, [String(row.id)]);
      if (duplicate.rowCount) { await client.query('ROLLBACK'); continue; }
      const source = await client.query<{id:string}>(
        `INSERT INTO knowledge_sources (kind, title, category, visibility, status)
         VALUES ('manual', $1, $2, 'preview', $3) RETURNING id`,
        [row.title, row.category, row.is_active ? 'processing' : 'archived']
      );
      const version = await client.query<{id:string}>(
        `INSERT INTO source_versions (source_id, version, status, mime_type, size_bytes, manual_content, parser_metadata)
         VALUES ($1, 1, $2, 'text/plain', $3, $4, $5::jsonb) RETURNING id`,
        [source.rows[0].id, row.is_active ? 'processing' : 'archived', Buffer.byteLength(row.content), row.content, JSON.stringify({ legacyKnowledgeId: String(row.id) })]
      );
      if (row.is_active) await client.query(`INSERT INTO ingestion_jobs (source_version_id) VALUES ($1)`, [version.rows[0].id]);
      await client.query('COMMIT'); imported++;
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }
  console.log(`Imported ${imported} legacy knowledge entries. Existing unanswered questions were retained; the semantic cache was intentionally not migrated.`);
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => pool.end());
