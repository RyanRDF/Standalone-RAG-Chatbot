import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import pool from '@/core/db';
import { getEnvironmentProviderStatus } from '@/core/provider-registry';
import { requirePermission } from '@/server/auth';
import { encryptSecret } from '@/server/secrets';

const ProviderSchema = z.object({
  name: z.string().trim().min(1).max(120),
  kind: z.enum(['openai', 'openai_compatible']),
  baseUrl: z.string().trim().url().optional().or(z.literal('')),
  apiKey: z.string().trim().min(1).max(1000),
  headers: z.record(z.string(), z.string()).default({}),
  answerModel: z.string().trim().min(1).max(160).default('gpt-4o-mini'),
  embeddingModel: z.string().trim().min(1).max(160).default('text-embedding-3-small'),
  visionModel: z.string().trim().min(1).max(160).default('gpt-4o-mini'),
  embeddingDimensions: z.number().int().min(1).max(100000).default(1536),
  maxOutputTokens: z.number().int().min(64).max(16384).default(500),
});

export async function GET(request: NextRequest) {
  const access = await requirePermission(request, 'view');
  if (access.denied) return access.denied;
  const { rows } = await pool.query(
    `SELECT pc.id, pc.name, pc.kind, pc.base_url, pc.is_active, pc.last_tested_at,
            pc.last_test_succeeded,
            COALESCE(json_agg(json_build_object(
              'capability', mp.capability,
              'modelId', mp.model_id,
              'embeddingDimensions', mp.embedding_dimensions,
              'maxOutputTokens', mp.max_output_tokens,
              'isActive', mp.is_active
            )) FILTER (WHERE mp.id IS NOT NULL), '[]') AS profiles
       FROM provider_connections pc
       LEFT JOIN model_profiles mp ON mp.provider_connection_id = pc.id
      GROUP BY pc.id
      ORDER BY pc.created_at DESC`
  );
  return NextResponse.json({ environment: getEnvironmentProviderStatus(), connections: rows });
}

export async function POST(request: NextRequest) {
  const access = await requirePermission(request, 'providers');
  if (access.denied) return access.denied;
  const parsed = ProviderSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues }, { status: 400 });
  const input = parsed.data;
  const baseUrl = input.kind === 'openai' ? input.baseUrl || 'https://api.openai.com/v1' : input.baseUrl;
  if (!baseUrl) return NextResponse.json({ error: 'A base URL is required for compatible providers.' }, { status: 400 });

  const tested = await testProvider(baseUrl, input.apiKey, input.headers, input.answerModel);
  if (!tested.ok) return NextResponse.json({ error: `Connection test failed: ${tested.error}` }, { status: 400 });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`UPDATE provider_connections SET is_active = FALSE`);
    const connection = await client.query<{ id: string }>(
      `INSERT INTO provider_connections
         (name, kind, base_url, encrypted_secret, encrypted_headers, is_active, last_tested_at, last_test_succeeded)
       VALUES ($1, $2, $3, $4, $5, TRUE, NOW(), TRUE)
       RETURNING id`,
      [
        input.name,
        input.kind,
        baseUrl,
        encryptSecret(input.apiKey),
        Object.keys(input.headers).length ? encryptSecret(JSON.stringify(input.headers)) : null,
      ]
    );
    const profiles = [
      ['answer', input.answerModel, null, input.maxOutputTokens],
      ['embedding', input.embeddingModel, input.embeddingDimensions, null],
      ['vision', input.visionModel, null, 300],
    ] as const;
    for (const profile of profiles) {
      await client.query(
        `INSERT INTO model_profiles
           (provider_connection_id, capability, model_id, embedding_dimensions, max_output_tokens)
         VALUES ($1, $2, $3, $4, $5)`,
        [connection.rows[0].id, ...profile]
      );
    }
    await client.query(
      `INSERT INTO audit_events (user_id, action, target_type, target_id)
       VALUES ($1, 'provider.created', 'provider_connection', $2)`,
      [access.session.user.id, connection.rows[0].id]
    );
    await client.query('COMMIT');
    return NextResponse.json({ id: connection.rows[0].id, tested: true }, { status: 201 });
  } catch (error) {
    await client.query('ROLLBACK');
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Could not save the provider.' }, { status: 500 });
  } finally {
    client.release();
  }
}

async function testProvider(baseUrl: string, apiKey: string, headers: Record<string, string>, model: string) {
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, '')}/models/${encodeURIComponent(model)}`, {
      headers: { Authorization: `Bearer ${apiKey}`, ...headers },
      signal: AbortSignal.timeout(15_000),
    });
    if (response.ok) return { ok: true as const };
    // Some compatible providers only implement the collection endpoint.
    const fallback = await fetch(`${baseUrl.replace(/\/$/, '')}/models`, {
      headers: { Authorization: `Bearer ${apiKey}`, ...headers },
      signal: AbortSignal.timeout(15_000),
    });
    return fallback.ok
      ? { ok: true as const }
      : { ok: false as const, error: `${fallback.status} ${(await fallback.text()).slice(0, 200)}` };
  } catch (error) {
    return { ok: false as const, error: error instanceof Error ? error.message : 'Network error' };
  }
}
