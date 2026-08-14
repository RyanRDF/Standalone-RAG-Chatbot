import { NextResponse, type NextRequest } from 'next/server';
import pool from '@/core/db';
import { auth } from '@/server/better-auth';
import { getAdminSession } from '@/server/auth';

export async function GET(request: NextRequest) {
  const session = await getAdminSession(request);
  const count = await pool
    .query<{ count: number }>('SELECT COUNT(*)::int AS count FROM "user"')
    .catch(() => ({ rows: [{ count: 0 }] }));
  return NextResponse.json({
    authenticated: !!session,
    configured: (count.rows[0]?.count ?? 0) > 0,
    user: session?.user ?? null,
  });
}

export async function DELETE(request: NextRequest) {
  return auth.api.signOut({ headers: request.headers, asResponse: true });
}
