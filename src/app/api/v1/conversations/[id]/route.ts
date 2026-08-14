import { NextResponse, type NextRequest } from 'next/server';
import { deleteConversation } from '@/core/conversations';
import { authenticatePublicClient, withCors } from '@/server/public-auth';
import pool from '@/core/db';

export async function DELETE(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const access = await authenticatePublicClient(request);
  if (access.denied) return access.denied;
  const { id } = await context.params;
  const token = request.headers.get('x-conversation-token');
  if (!token) return withCors(NextResponse.json({ error: 'Conversation token is required.' }, { status: 401 }), access.client);
  const deleted = await deleteConversation(id, token);
  return withCors(deleted
    ? NextResponse.json({ deleted: true })
    : NextResponse.json({ error: 'Conversation not found.' }, { status: 404 }), access.client);
}

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (!origin) return new Response(null, { status: 204 });
  const allowed = await pool.query(`SELECT 1 FROM api_clients WHERE kind='browser' AND is_active=TRUE AND allowed_origins @> $1::jsonb LIMIT 1`, [JSON.stringify([origin])]);
  if (!allowed.rowCount && origin !== request.nextUrl.origin) return new Response(null, { status: 403 });
  return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'DELETE, OPTIONS', 'Access-Control-Allow-Headers': 'X-Chat-Client, X-Conversation-Token', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } });
}
