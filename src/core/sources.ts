import { randomUUID } from 'node:crypto';
import pool from '@/core/db';

export type SourceVisibility = 'answer_only' | 'preview' | 'download';

export interface SourceSummary {
  id: string;
  kind: 'manual' | 'file';
  title: string;
  category: string | null;
  visibility: SourceVisibility;
  status: string;
  currentVersion: number;
  publishedVersionId: string | null;
  originalFileName: string | null;
  mimeType: string | null;
  chunkCount: number;
  assetCount: number;
  jobStatus: string | null;
  jobProgress: number | null;
  jobError: string | null;
  updatedAt: string;
}

export async function listSources(): Promise<SourceSummary[]> {
  const { rows } = await pool.query<{
    id: string;
    kind: 'manual' | 'file';
    title: string;
    category: string | null;
    visibility: SourceVisibility;
    status: string;
    current_version: number;
    published_version_id: string | null;
    original_file_name: string | null;
    mime_type: string | null;
    chunk_count: number;
    asset_count: number;
    job_status: string | null;
    job_progress: number | null;
    job_error: string | null;
    updated_at: Date;
  }>(
    `SELECT ks.id, ks.kind, ks.title, ks.category, ks.visibility, ks.status,
            ks.current_version, ks.published_version_id, sv.original_file_name, sv.mime_type,
            COUNT(DISTINCT kc.id)::int AS chunk_count,
            COUNT(DISTINCT ka.id)::int AS asset_count,
            latest_job.status AS job_status, latest_job.progress AS job_progress,
            latest_job.error AS job_error, ks.updated_at
       FROM knowledge_sources ks
       LEFT JOIN source_versions sv ON sv.source_id = ks.id AND sv.version = ks.current_version
       LEFT JOIN knowledge_chunks kc ON kc.source_version_id = sv.id
       LEFT JOIN knowledge_assets ka ON ka.source_version_id = sv.id
       LEFT JOIN LATERAL (
         SELECT status, progress, error
           FROM ingestion_jobs
          WHERE source_version_id = sv.id
          ORDER BY created_at DESC
          LIMIT 1
       ) latest_job ON TRUE
      WHERE ks.status <> 'archived'
      GROUP BY ks.id, sv.id, latest_job.status, latest_job.progress, latest_job.error
      ORDER BY ks.updated_at DESC`
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    title: row.title,
    category: row.category,
    visibility: row.visibility,
    status: row.status,
    currentVersion: row.current_version,
    publishedVersionId: row.published_version_id,
    originalFileName: row.original_file_name,
    mimeType: row.mime_type,
    chunkCount: row.chunk_count,
    assetCount: row.asset_count,
    jobStatus: row.job_status,
    jobProgress: row.job_progress,
    jobError: row.job_error,
    updatedAt: row.updated_at.toISOString(),
  }));
}

export async function createManualSource(input: {
  title: string;
  content: string;
  category?: string | null;
  visibility: SourceVisibility;
  userId: string;
}): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const sourceId = randomUUID();
    const versionId = randomUUID();
    await client.query(
      `INSERT INTO knowledge_sources
         (id, kind, title, category, visibility, status, current_version, created_by)
       VALUES ($1, 'manual', $2, $3, $4, 'processing', 1, $5)`,
      [sourceId, input.title.trim(), input.category?.trim() || null, input.visibility, input.userId]
    );
    await client.query(
      `INSERT INTO source_versions (id, source_id, version, status, manual_content, mime_type, size_bytes)
       VALUES ($1, $2, 1, 'processing', $3, 'text/plain', $4)`,
      [versionId, sourceId, input.content.trim(), Buffer.byteLength(input.content, 'utf8')]
    );
    await client.query(`INSERT INTO ingestion_jobs (source_version_id) VALUES ($1)`, [versionId]);
    await audit(client, input.userId, 'knowledge.manual_created', 'knowledge_source', sourceId);
    await client.query('COMMIT');
    return sourceId;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function createFileSource(input: {
  title: string;
  category?: string | null;
  visibility: SourceVisibility;
  userId: string;
  originalFileName: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
}): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const duplicate = await client.query(
      `SELECT 1 FROM source_versions sv
       JOIN knowledge_sources ks ON ks.id = sv.source_id
       WHERE sv.sha256 = $1 AND ks.status <> 'archived' LIMIT 1`,
      [input.sha256]
    );
    if (duplicate.rowCount) throw new Error('This exact document has already been uploaded.');

    const sourceId = randomUUID();
    const versionId = randomUUID();
    await client.query(
      `INSERT INTO knowledge_sources
         (id, kind, title, category, visibility, status, current_version, created_by)
       VALUES ($1, 'file', $2, $3, $4, 'processing', 1, $5)`,
      [sourceId, input.title.trim(), input.category?.trim() || null, input.visibility, input.userId]
    );
    await client.query(
      `INSERT INTO source_versions
         (id, source_id, version, status, original_file_name, stored_path, mime_type, size_bytes, sha256)
       VALUES ($1, $2, 1, 'processing', $3, $4, $5, $6, $7)`,
      [versionId, sourceId, input.originalFileName, input.storedPath, input.mimeType, input.sizeBytes, input.sha256]
    );
    await client.query(
      `INSERT INTO knowledge_assets
         (source_id, source_version_id, kind, storage_path, mime_type, file_name, title, sha256, approved)
       VALUES ($1, $2, 'document', $3, $4, $5, $6, $7, TRUE)`,
      [sourceId, versionId, input.storedPath, input.mimeType, input.originalFileName, input.title, input.sha256]
    );
    await client.query(`INSERT INTO ingestion_jobs (source_version_id) VALUES ($1)`, [versionId]);
    await audit(client, input.userId, 'knowledge.file_uploaded', 'knowledge_source', sourceId);
    await client.query('COMMIT');
    return sourceId;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function publishSource(sourceId: string, userId: string): Promise<string> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const source = await client.query<{ version_id: string; status: string }>(
      `SELECT sv.id AS version_id, sv.status
         FROM knowledge_sources ks
         JOIN source_versions sv ON sv.source_id = ks.id AND sv.version = ks.current_version
        WHERE ks.id = $1
        FOR UPDATE OF ks, sv`,
      [sourceId]
    );
    if (!source.rows[0]) throw new Error('Knowledge source not found.');
    if (source.rows[0].status !== 'ready') throw new Error('Only a reviewed and ready source can be published.');

    await client.query(`UPDATE knowledge_generations SET status = 'archived' WHERE status = 'published'`);
    const generation = await client.query<{ id: string }>(
      `INSERT INTO knowledge_generations (status, published_at) VALUES ('published', NOW()) RETURNING id`
    );
    await client.query(
      `UPDATE knowledge_sources
          SET status = 'published', published_version_id = $2, updated_at = NOW()
        WHERE id = $1`,
      [sourceId, source.rows[0].version_id]
    );
    await client.query(`UPDATE source_versions SET status = 'published' WHERE id = $1`, [source.rows[0].version_id]);
    await client.query(
      `UPDATE knowledge_chunks c SET generation_id = $1
         FROM knowledge_sources ks
        WHERE ks.id = c.source_id AND ks.status = 'published'
          AND ks.published_version_id = c.source_version_id`,
      [generation.rows[0].id]
    );
    await client.query(`DELETE FROM response_cache_v2`);
    await audit(client, userId, 'knowledge.published', 'knowledge_source', sourceId);
    await client.query('COMMIT');
    return generation.rows[0].id;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function archiveSource(sourceId: string, userId: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      `UPDATE knowledge_sources SET status = 'archived', updated_at = NOW() WHERE id = $1 AND status <> 'archived'`,
      [sourceId]
    );
    if (result.rowCount) {
      await client.query(`DELETE FROM response_cache_v2`);
      await audit(client, userId, 'knowledge.archived', 'knowledge_source', sourceId);
    }
    await client.query('COMMIT');
    return !!result.rowCount;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function audit(
  client: { query: (query: string, values?: unknown[]) => Promise<unknown> },
  userId: string,
  action: string,
  targetType: string,
  targetId: string
) {
  await client.query(
    `INSERT INTO audit_events (user_id, action, target_type, target_id) VALUES ($1, $2, $3, $4)`,
    [userId, action, targetType, targetId]
  );
}
