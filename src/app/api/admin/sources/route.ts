import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import {
  archiveSource,
  createFileSource,
  createManualSource,
  listSources,
  publishSource,
  type SourceVisibility,
} from '@/core/sources';
import { requirePermission } from '@/server/auth';
import { safeDisplayFileName, validateDocumentUpload } from '@/ingestion/validation';
import { storeBuffer } from '@/ingestion/storage';
import pool from '@/core/db';

const ManualSchema = z.object({
  kind: z.literal('manual'),
  title: z.string().trim().min(1).max(255),
  content: z.string().trim().min(1).max(2_000_000),
  category: z.string().trim().max(100).optional().nullable(),
  visibility: z.enum(['answer_only', 'preview', 'download']).default('preview'),
});

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get('id');
  const access = await requirePermission(request, id ? 'edit' : 'view');
  if (access.denied) return access.denied;
  if (id) {
    const source = await pool.query(
      `SELECT ks.id, ks.title, ks.visibility, ks.status, sv.id AS version_id, sv.parser_metadata
         FROM knowledge_sources ks
         JOIN source_versions sv ON sv.source_id = ks.id AND sv.version = ks.current_version
        WHERE ks.id = $1 AND ks.status <> 'archived'`,
      [id]
    );
    if (!source.rows[0]) return NextResponse.json({ error: 'Source not found.' }, { status: 404 });
    const chunks = await pool.query(
      `SELECT id, ordinal, heading, content, page_start, page_end, token_count, metadata
         FROM knowledge_chunks WHERE source_version_id = $1 ORDER BY ordinal LIMIT 250`,
      [source.rows[0].version_id]
    );
    const assets = await pool.query(
      `SELECT id, kind, mime_type, file_name, title, caption, alt_text, page, external_url, approved
         FROM knowledge_assets WHERE source_version_id = $1 ORDER BY kind, page NULLS LAST, created_at`,
      [source.rows[0].version_id]
    );
    return NextResponse.json({ source: source.rows[0], chunks: chunks.rows, assets: assets.rows });
  }
  return NextResponse.json({ sources: await listSources() });
}

export async function POST(request: NextRequest) {
  const access = await requirePermission(request, 'edit');
  if (access.denied) return access.denied;
  if (!(await consumeUploadLimit(access.session.user.id))) {
    return NextResponse.json({ error: 'Upload/create limit exceeded. Try again in one minute.' }, { status: 429 });
  }

  try {
    if (request.headers.get('content-type')?.includes('multipart/form-data')) {
      const form = await request.formData();
      const file = form.get('file');
      if (!(file instanceof File)) return NextResponse.json({ error: 'A document file is required.' }, { status: 400 });
      const buffer = Buffer.from(await file.arrayBuffer());
      const validated = await validateDocumentUpload(file.name, buffer);
      const originalFileName = safeDisplayFileName(file.name);
      const visibility = parseVisibility(form.get('visibility'));
      const title = String(form.get('title') || originalFileName.replace(/\.[^.]+$/, '')).trim().slice(0, 255);
      const category = String(form.get('category') || '').trim().slice(0, 100) || null;
      const storedPath = await storeBuffer({
        directory: `uploads/${new Date().toISOString().slice(0, 7)}`,
        extension: validated.extension,
        data: buffer,
      });
      const id = await createFileSource({
        title,
        category,
        visibility,
        userId: access.session.user.id,
        originalFileName,
        storedPath,
        mimeType: validated.mimeType,
        sizeBytes: validated.sizeBytes,
        sha256: validated.sha256,
      });
      return NextResponse.json({ id, queued: true }, { status: 201 });
    }

    const parsed = ManualSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return NextResponse.json({ error: 'Valid title and content are required.' }, { status: 400 });
    const id = await createManualSource({
      ...parsed.data,
      userId: access.session.user.id,
    });
    return NextResponse.json({ id, queued: true }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not create the source.';
    return NextResponse.json({ error: message }, { status: /already|only|exceed|valid/i.test(message) ? 400 : 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; action?: unknown; assetId?:unknown; approved?:unknown } | null;
  const access = await requirePermission(request, body?.action === 'publish' ? 'publish' : 'edit');
  if (access.denied) return access.denied;
  if (body?.action === 'asset_approval' && typeof body.assetId === 'string' && typeof body.approved === 'boolean') {
    const result = await pool.query(
      `UPDATE knowledge_assets ka SET approved=$2
        FROM knowledge_sources ks
       WHERE ka.id=$1 AND ks.id=ka.source_id AND ks.status IN ('processing','ready','failed')
       RETURNING ka.id`, [body.assetId, body.approved]
    );
    if (!result.rowCount) return NextResponse.json({ error:'Asset is not editable.' }, { status:409 });
    await pool.query(`INSERT INTO audit_events(user_id,action,target_type,target_id,metadata) VALUES($1,'knowledge.asset_reviewed','knowledge_asset',$2,$3::jsonb)`, [access.session.user.id, body.assetId, JSON.stringify({ approved:body.approved })]);
    return NextResponse.json({ updated:true });
  }
  if (typeof body?.id === 'string' && (body.action === 'retry' || body.action === 'reprocess')) {
    const action = body.action as 'retry' | 'reprocess';
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{ version_id: string }>(
        `SELECT sv.id AS version_id
           FROM knowledge_sources ks
           JOIN source_versions sv ON sv.source_id = ks.id AND sv.version = ks.current_version
          WHERE ks.id = $1
            AND (($2 = 'retry' AND ks.status = 'failed')
              OR ($2 = 'reprocess' AND ks.status = 'ready'))
          FOR UPDATE OF ks, sv`,
        [body.id, action]
      );
      if (!result.rows[0]) {
        await client.query('ROLLBACK');
        return NextResponse.json(
          { error: action === 'retry' ? 'Only failed sources can be retried.' : 'Only ready sources can be reprocessed.' },
          { status: 409 }
        );
      }
      await client.query(
        `UPDATE ingestion_jobs
            SET status = 'queued', attempts = 0, progress = 0, error = NULL,
                locked_at = NULL, locked_by = NULL, completed_at = NULL, updated_at = NOW()
          WHERE source_version_id = $1`,
        [result.rows[0].version_id]
      );
      await client.query(`UPDATE source_versions SET status = 'processing' WHERE id = $1`, [result.rows[0].version_id]);
      await client.query(`UPDATE knowledge_sources SET status = 'processing', updated_at = NOW() WHERE id = $1`, [body.id]);
      await client.query(
        `INSERT INTO audit_events(user_id, action, target_type, target_id)
         VALUES($1, $3, 'knowledge_source', $2)`,
        [access.session.user.id, body.id, action === 'retry' ? 'knowledge.processing_retried' : 'knowledge.reprocessed']
      );
      await client.query('COMMIT');
      return NextResponse.json({ queued: true });
    } catch (error) {
      await client.query('ROLLBACK');
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not retry processing.' }, { status: 500 });
    } finally {
      client.release();
    }
  }
  if (typeof body?.id !== 'string' || body.action !== 'publish') {
    return NextResponse.json({ error: 'A valid source action is required.' }, { status: 400 });
  }
  try {
    const generationId = await publishSource(body.id, access.session.user.id);
    return NextResponse.json({ published: true, generationId });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not publish the source.' }, { status: 409 });
  }
}

export async function DELETE(request: NextRequest) {
  const access = await requirePermission(request, 'publish');
  if (access.denied) return access.denied;
  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id is required.' }, { status: 400 });
  return NextResponse.json({ archived: await archiveSource(id, access.session.user.id) });
}

function parseVisibility(value: FormDataEntryValue | null): SourceVisibility {
  return value === 'answer_only' || value === 'download' ? value : 'preview';
}

async function consumeUploadLimit(userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ count: number }>(
    `INSERT INTO rate_counters (key, window_start, count)
     VALUES ($1, date_trunc('minute', NOW()), 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = rate_counters.count + 1
     RETURNING count`,
    [`upload:${userId}`]
  );
  return (rows[0]?.count ?? 1) <= 10;
}
