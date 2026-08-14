import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import pool from '@/core/db';
import { authenticatePublicClient, withCors } from '@/server/public-auth';

const FeedbackSchema = z.object({
  messageId: z.string().uuid().optional(),
  rating: z.number().int().min(-1).max(1).optional(),
  comment: z.string().trim().max(2000).optional(),
});

export async function POST(request: NextRequest) {
  const access = await authenticatePublicClient(request);
  if (access.denied) return access.denied;
  const parsed = FeedbackSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || (parsed.data.rating === undefined && !parsed.data.comment)) {
    return withCors(NextResponse.json({ error: 'A rating or comment is required.' }, { status: 400 }), access.client);
  }
  await pool.query(
    `INSERT INTO feedback (message_id, rating, comment) VALUES ($1, $2, $3)`,
    [parsed.data.messageId ?? null, parsed.data.rating ?? null, parsed.data.comment ?? null]
  );
  return withCors(NextResponse.json({ saved: true }, { status: 201 }), access.client);
}

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (!origin) return new Response(null, { status: 204 });
  const allowed = await pool.query(`SELECT 1 FROM api_clients WHERE kind='browser' AND is_active=TRUE AND allowed_origins @> $1::jsonb LIMIT 1`, [JSON.stringify([origin])]);
  if (!allowed.rowCount && origin !== request.nextUrl.origin) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Chat-Client', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } });
}
