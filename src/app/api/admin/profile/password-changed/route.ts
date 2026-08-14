import { NextResponse, type NextRequest } from 'next/server';
import pool from '@/core/db';
import { getAdminSession } from '@/server/auth';

export async function POST(request: NextRequest) {
  const session = await getAdminSession(request);
  if (!session) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  await pool.query(
    `UPDATE "user" SET must_change_password = FALSE, updated_at = NOW() WHERE id = $1`,
    [session.user.id]
  );
  await pool.query(
    `INSERT INTO audit_events (user_id, action, target_type, target_id)
     VALUES ($1, 'team.password_changed', 'user', $1)`,
    [session.user.id]
  );
  return NextResponse.json({ changed: true });
}
