import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import pool from '@/core/db';
import { requirePermission } from '@/server/auth';
import { hashPassword } from '@/server/password';
import { opaqueToken } from '@/server/secrets';

const CreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  role: z.enum(['owner', 'admin', 'editor', 'viewer']),
});

export async function GET(request: NextRequest) {
  const access = await requirePermission(request, 'view');
  if (access.denied) return access.denied;
  const { rows } = await pool.query(
    `SELECT id, name, email, role, must_change_password, created_at, updated_at
       FROM "user" ORDER BY created_at`
  );
  return NextResponse.json({ users: rows, currentUserId: access.session.user.id });
}

export async function POST(request: NextRequest) {
  const access = await requirePermission(request, 'team');
  if (access.denied) return access.denied;
  const parsed = CreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues }, { status: 400 });
  if (parsed.data.role === 'owner' && access.session.user.role !== 'owner') {
    return NextResponse.json({ error: 'Only an owner can create another owner.' }, { status: 403 });
  }
  const temporaryPassword = `Temp-${opaqueToken(12)}`;
  const userId = randomUUID();
  const now = new Date();
  const password = await hashPassword(temporaryPassword);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO "user"
         (id, name, email, email_verified, role, must_change_password, created_at, updated_at)
       VALUES ($1, $2, $3, TRUE, $4, TRUE, $5, $5)`,
      [userId, parsed.data.name, parsed.data.email.toLowerCase(), parsed.data.role, now]
    );
    await client.query(
      `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
       VALUES ($1, $2, 'credential', $2, $3, $4, $4)`,
      [randomUUID(), userId, password, now]
    );
    await client.query(
      `INSERT INTO audit_events (user_id, action, target_type, target_id, metadata)
       VALUES ($1, 'team.user_created', 'user', $2, $3::jsonb)`,
      [access.session.user.id, userId, JSON.stringify({ role: parsed.data.role })]
    );
    await client.query('COMMIT');
    return NextResponse.json({ id: userId, temporaryPassword, shownOnce: true }, { status: 201 });
  } catch (error) {
    await client.query('ROLLBACK');
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not create the team member.' }, { status: 409 });
  } finally {
    client.release();
  }
}

export async function PATCH(request: NextRequest) {
  const access = await requirePermission(request, 'team');
  if (access.denied) return access.denied;
  const body = (await request.json().catch(() => null)) as { id?: string; role?: string } | null;
  if (!body?.id || !['owner', 'admin', 'editor', 'viewer'].includes(body.role || '')) {
    return NextResponse.json({ error: 'A user id and valid role are required.' }, { status: 400 });
  }
  const target = await pool.query<{ role: string }>(`SELECT role FROM "user" WHERE id = $1`, [body.id]);
  if (!target.rows[0]) return NextResponse.json({ error: 'User not found.' }, { status: 404 });
  if ((target.rows[0].role === 'owner' || body.role === 'owner') && access.session.user.role !== 'owner') {
    return NextResponse.json({ error: 'Only an owner can modify owner roles.' }, { status: 403 });
  }
  await pool.query(`UPDATE "user" SET role = $2, updated_at = NOW() WHERE id = $1`, [body.id, body.role]);
  await pool.query(
    `INSERT INTO audit_events (user_id, action, target_type, target_id, metadata)
     VALUES ($1, 'team.role_changed', 'user', $2, $3::jsonb)`,
    [access.session.user.id, body.id, JSON.stringify({ from: target.rows[0].role, to: body.role })]
  );
  return NextResponse.json({ updated: true });
}

export async function DELETE(request: NextRequest) {
  const access = await requirePermission(request, 'destructive');
  if (access.denied) return access.denied;
  const id = request.nextUrl.searchParams.get('id');
  if (!id || id === access.session.user.id) {
    return NextResponse.json({ error: 'You cannot delete this account.' }, { status: 400 });
  }
  const target = await pool.query<{ role: string }>(`SELECT role FROM "user" WHERE id = $1`, [id]);
  if (target.rows[0]?.role === 'owner') {
    const owners = await pool.query<{ count: number }>(`SELECT COUNT(*)::int AS count FROM "user" WHERE role = 'owner'`);
    if ((owners.rows[0]?.count ?? 0) <= 1) return NextResponse.json({ error: 'The last owner cannot be deleted.' }, { status: 409 });
  }
  const result = await pool.query(`DELETE FROM "user" WHERE id = $1`, [id]);
  if (result.rowCount) {
    await pool.query(
      `INSERT INTO audit_events (user_id, action, target_type, target_id) VALUES ($1, 'team.user_deleted', 'user', $2)`,
      [access.session.user.id, id]
    );
  }
  return NextResponse.json({ deleted: !!result.rowCount });
}
