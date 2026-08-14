import { NextResponse, type NextRequest } from 'next/server';
import pool from '@/core/db';
import { readStoredFile } from '@/ingestion/storage';
import { verifyAssetSignature } from '@/server/asset-signing';

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const expires = Number(request.nextUrl.searchParams.get('expires'));
  const download = request.nextUrl.searchParams.get('download') === '1' ? '1' : '0';
  const signature = request.nextUrl.searchParams.get('signature') || '';
  if (!verifyAssetSignature(id, expires, download, signature)) {
    return NextResponse.json({ error: 'Asset URL is invalid or expired.' }, { status: 403 });
  }

  const { rows } = await pool.query<{
    storage_path: string | null;
    mime_type: string | null;
    file_name: string | null;
    kind: 'image' | 'document' | 'link';
    visibility: 'answer_only' | 'preview' | 'download';
  }>(
    `SELECT ka.storage_path, ka.mime_type, ka.file_name, ka.kind, ks.visibility
       FROM knowledge_assets ka
       JOIN knowledge_sources ks ON ks.id = ka.source_id
      WHERE ka.id = $1 AND ka.approved = TRUE AND ks.status = 'published'`,
    [id]
  );
  const asset = rows[0];
  if (!asset?.storage_path || asset.visibility === 'answer_only') {
    return NextResponse.json({ error: 'Asset not found.' }, { status: 404 });
  }
  if (download === '1' && (asset.kind !== 'document' || asset.visibility !== 'download')) {
    return NextResponse.json({ error: 'Download is not permitted for this source.' }, { status: 403 });
  }

  try {
    const data = await readStoredFile(asset.storage_path);
    const disposition = download === '1' ? 'attachment' : 'inline';
    const safeName = (asset.file_name || 'asset').replace(/["\r\n]/g, '');
    return new Response(new Uint8Array(data), {
      headers: {
        'Content-Type': asset.mime_type || 'application/octet-stream',
        'Content-Length': String(data.length),
        'Content-Disposition': `${disposition}; filename="${safeName}"`,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Stored asset is unavailable.' }, { status: 404 });
  }
}
