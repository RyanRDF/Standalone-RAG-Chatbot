import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import pool from '@/core/db';
import { requirePermission } from '@/server/auth';
import { opaqueToken, sha256 } from '@/server/secrets';

const ClientSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['browser', 'server']),
  allowedOrigins: z.array(z.string().url()).max(20).default([]),
  requestsPerMinute: z.number().int().min(1).max(10000).default(60),
});

export async function GET(request: NextRequest) {
  const access = await requirePermission(request, 'view');
  if (access.denied) return access.denied;
  const { rows } = await pool.query(
    `SELECT id, name, kind, public_id, allowed_origins, scopes, requests_per_minute,
            is_active, created_at, last_used_at
       FROM api_clients ORDER BY created_at DESC`
  );
  return NextResponse.json({ clients: rows });
}

export async function POST(request: NextRequest) {
  const access = await requirePermission(request, 'publish');
  if (access.denied) return access.denied;
  const body = await request.json().catch(() => null);
  if (body?.action === 'rotate' && typeof body.id === 'string') {
    const rawKey = `chat_sk_${opaqueToken(32)}`;
    const result = await pool.query(
      `UPDATE api_clients SET key_hash = $2 WHERE id = $1 AND kind = 'server' RETURNING id`,
      [body.id, sha256(rawKey)]
    );
    if (result.rowCount) await audit(access.session.user.id, 'api_client.rotated', body.id);
    return result.rowCount
      ? NextResponse.json({ key: rawKey, shownOnce: true })
      : NextResponse.json({ error: 'Server client not found.' }, { status: 404 });
  }

  const parsed = ClientSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues }, { status: 400 });
  const input = parsed.data;
  if (input.kind === 'browser' && input.allowedOrigins.length === 0) {
    return NextResponse.json({ error: 'Browser clients need at least one exact allowed origin.' }, { status: 400 });
  }
  const publicId = `client_${opaqueToken(12)}`;
  const rawKey = input.kind === 'server' ? `chat_sk_${opaqueToken(32)}` : null;
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO api_clients
       (name, kind, public_id, key_hash, allowed_origins, requests_per_minute)
     VALUES ($1, $2, $3, $4, $5::jsonb, $6)
     RETURNING id`,
    [input.name, input.kind, publicId, rawKey ? sha256(rawKey) : null, JSON.stringify(input.allowedOrigins), input.requestsPerMinute]
  );
  await audit(access.session.user.id, 'api_client.created', rows[0].id);
  return NextResponse.json({ id: rows[0].id, publicId, key: rawKey, shownOnce: !!rawKey }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const access = await requirePermission(request, 'publish');
  if (access.denied) return access.denied;
  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id is required.' }, { status: 400 });
  const result = await pool.query(`UPDATE api_clients SET is_active = FALSE WHERE id = $1`, [id]);
  if (result.rowCount) await audit(access.session.user.id, 'api_client.revoked', id);
  return NextResponse.json({ revoked: !!result.rowCount });
}

async function audit(userId: string, action: string, targetId: string) {
  await pool.query(`INSERT INTO audit_events (user_id, action, target_type, target_id) VALUES ($1, $2, 'api_client', $3)`, [userId, action, targetId]);
}
