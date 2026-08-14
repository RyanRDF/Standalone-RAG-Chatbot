import { NextResponse, type NextRequest } from 'next/server';
import pool from '@/core/db';
import { requirePermission } from '@/server/auth';
import { readStoredFile } from '@/ingestion/storage';

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const access = await requirePermission(request, 'edit');
  if (access.denied) return access.denied;
  const { id } = await context.params;
  const { rows } = await pool.query<{ storage_path:string|null; mime_type:string|null; file_name:string|null }>(
    `SELECT ka.storage_path, ka.mime_type, ka.file_name
       FROM knowledge_assets ka JOIN knowledge_sources ks ON ks.id = ka.source_id
      WHERE ka.id = $1 AND ks.status <> 'archived'`, [id]
  );
  const asset = rows[0];
  if (!asset?.storage_path) return NextResponse.json({ error: 'Asset not found.' }, { status: 404 });
  try {
    const data = await readStoredFile(asset.storage_path);
    const name = (asset.file_name || 'asset').replace(/["\r\n]/g, '');
    return new Response(new Uint8Array(data), { headers: { 'Content-Type': asset.mime_type || 'application/octet-stream', 'Content-Disposition': `inline; filename="${name}"`, 'Cache-Control': 'private, max-age=60', 'X-Content-Type-Options': 'nosniff' } });
  } catch { return NextResponse.json({ error: 'Stored asset is unavailable.' }, { status: 404 }); }
}
