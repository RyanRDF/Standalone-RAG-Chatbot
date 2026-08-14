import { randomUUID } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import pool from '@/core/db';
import { hashPassword } from '@/server/password';
import { safeEqual } from '@/server/secrets';
import { getEnvironmentProviderStatus } from '@/core/provider-registry';

const SetupSchema = z.object({
  setupToken: z.string().min(1),
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
});

export async function GET() {
  try {
    const result = await pool.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM "user"');
    return NextResponse.json({
      required: (result.rows[0]?.count ?? 0) === 0,
      environmentProvider: getEnvironmentProviderStatus(),
    });
  } catch (error) {
    console.error('[setup] database check failed', error);
    return NextResponse.json(
      { error: 'Database schema is not ready. Run npm run db:setup first.' },
      { status: 503 }
    );
  }
}

export async function POST(request: NextRequest) {
  const parsed = SetupSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Name, valid email, setup token and a 12+ character password are required.' }, { status: 400 });
  }

  const expected = process.env.SETUP_TOKEN?.trim();
  if (!expected || !safeEqual(expected, parsed.data.setupToken)) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    return NextResponse.json({ error: 'Invalid setup token.' }, { status: 401 });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('LOCK TABLE "user" IN SHARE ROW EXCLUSIVE MODE');
    const count = await client.query<{ count: number }>('SELECT COUNT(*)::int AS count FROM "user"');
    if ((count.rows[0]?.count ?? 0) > 0) {
      await client.query('ROLLBACK');
      return NextResponse.json({ error: 'Setup has already been completed.' }, { status: 409 });
    }

    const userId = randomUUID();
    const now = new Date();
    const password = await hashPassword(parsed.data.password);
    await client.query(
      `INSERT INTO "user"
         (id, name, email, email_verified, role, must_change_password, created_at, updated_at)
       VALUES ($1, $2, $3, TRUE, 'owner', FALSE, $4, $4)`,
      [userId, parsed.data.name, parsed.data.email.toLowerCase(), now]
    );
    await client.query(
      `INSERT INTO account
         (id, account_id, provider_id, user_id, password, created_at, updated_at)
       VALUES ($1, $2, 'credential', $2, $3, $4, $4)`,
      [randomUUID(), userId, password, now]
    );
    await client.query(
      `INSERT INTO audit_events (user_id, action, target_type, target_id)
       VALUES ($1, 'setup.owner_created', 'user', $1)`,
      [userId]
    );
    await client.query('COMMIT');
    return NextResponse.json({ created: true }, { status: 201 });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('[setup] owner creation failed', error);
    return NextResponse.json({ error: 'Could not create the owner account.' }, { status: 500 });
  } finally {
    client.release();
  }
}
