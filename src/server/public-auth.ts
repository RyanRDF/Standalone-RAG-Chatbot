import { NextResponse, type NextRequest } from 'next/server';
import pool from '@/core/db';
import { sha256 } from '@/server/secrets';

export interface PublicClientContext {
  id: string | null;
  publicId: string;
  kind: 'browser' | 'server' | 'local';
  allowedOrigin: string | null;
  requestsPerMinute: number;
}

interface ClientRow {
  id: string;
  public_id: string;
  kind: 'browser' | 'server';
  allowed_origins: string[];
  requests_per_minute: number;
}

export async function authenticatePublicClient(
  request: NextRequest
): Promise<{ client: PublicClientContext; denied: null } | { client: null; denied: NextResponse }> {
  const origin = request.headers.get('origin');
  const authorization = request.headers.get('authorization');
  let client: PublicClientContext | null = null;

  if (authorization?.startsWith('Bearer ')) {
    const key = authorization.slice(7).trim();
    const { rows } = await pool.query<ClientRow>(
      `SELECT id, public_id, kind, allowed_origins, requests_per_minute
         FROM api_clients
        WHERE kind = 'server' AND key_hash = $1 AND is_active = TRUE
        LIMIT 1`,
      [sha256(key)]
    );
    if (rows[0]) client = toContext(rows[0], null);
  } else if (request.headers.get('x-chat-client')) {
    const publicId = request.headers.get('x-chat-client')!;
    const { rows } = await pool.query<ClientRow>(
      `SELECT id, public_id, kind, allowed_origins, requests_per_minute
         FROM api_clients
        WHERE kind = 'browser' AND public_id = $1 AND is_active = TRUE
        LIMIT 1`,
      [publicId]
    );
    if (rows[0] && origin && rows[0].allowed_origins.includes(origin)) {
      client = toContext(rows[0], origin);
    }
  } else if (!origin || isSameOrigin({
    origin,
    requestOrigin: request.nextUrl.origin,
    host: request.headers.get('host'),
    forwardedHost: request.headers.get('x-forwarded-host'),
    forwardedProto: request.headers.get('x-forwarded-proto'),
  })) {
    client = {
      id: null,
      publicId: 'local-widget',
      kind: 'local',
      allowedOrigin: origin,
      requestsPerMinute: 60,
    };
  }

  if (!client) {
    return {
      client: null,
      denied: NextResponse.json({ error: 'Invalid API client, server key, or browser origin.' }, { status: 401 }),
    };
  }

  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const rateKey = `chat:${client.id ?? 'local'}:${forwarded || 'unknown'}`;
  const allowed = await consumeRateLimit(rateKey, client.requestsPerMinute);
  if (!allowed) {
    return {
      client: null,
      denied: NextResponse.json({ error: 'Rate limit exceeded. Try again shortly.' }, { status: 429 }),
    };
  }

  if (client.id) {
    void pool.query(`UPDATE api_clients SET last_used_at = NOW() WHERE id = $1`, [client.id]).catch(() => undefined);
  }
  return { client, denied: null };
}

export interface OriginCheckInput {
  origin: string;
  requestOrigin: string;
  host?: string | null;
  forwardedHost?: string | null;
  forwardedProto?: string | null;
}

/**
 * Next.js can see an internal container origin such as http://0.0.0.0:3000 even
 * when the browser is on http://localhost:3000. Host/forwarded headers preserve
 * the public origin, so include them in the same-origin comparison.
 */
export function isSameOrigin(input: OriginCheckInput): boolean {
  const browserOrigin = normalizedOrigin(input.origin);
  if (!browserOrigin) return false;
  const candidates = new Set<string>();
  const direct = normalizedOrigin(input.requestOrigin);
  if (direct) candidates.add(direct);

  const forwardedProto = firstHeaderValue(input.forwardedProto);
  for (const host of [firstHeaderValue(input.forwardedHost), firstHeaderValue(input.host)]) {
    if (!host) continue;
    for (const protocol of [forwardedProto, new URL(browserOrigin).protocol.replace(':', '')]) {
      if (!protocol || !/^https?$/i.test(protocol)) continue;
      const candidate = normalizedOrigin(`${protocol.toLowerCase()}://${host}`);
      if (candidate) candidates.add(candidate);
    }
  }

  for (const configured of [process.env.BETTER_AUTH_URL, process.env.PUBLIC_APP_URL]) {
    const candidate = normalizedOrigin(configured);
    if (candidate) candidates.add(candidate);
  }
  return candidates.has(browserOrigin);
}

function normalizedOrigin(value: string | null | undefined): string | null {
  if (!value || value === 'null') return null;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url.origin.toLowerCase() : null;
  } catch {
    return null;
  }
}

function firstHeaderValue(value: string | null | undefined): string | null {
  return value?.split(',')[0]?.trim() || null;
}

export function withCors(response: NextResponse | Response, client: PublicClientContext): Response {
  if (client.allowedOrigin) {
    response.headers.set('Access-Control-Allow-Origin', client.allowedOrigin);
    response.headers.set('Vary', 'Origin');
  }
  return response;
}

async function consumeRateLimit(key: string, limit: number): Promise<boolean> {
  const { rows } = await pool.query<{ count: number }>(
    `INSERT INTO rate_counters (key, window_start, count)
     VALUES ($1, date_trunc('minute', NOW()), 1)
     ON CONFLICT (key, window_start)
     DO UPDATE SET count = rate_counters.count + 1
     RETURNING count`,
    [key]
  );
  if (Math.random() < 0.01) {
    void pool.query(`DELETE FROM rate_counters WHERE window_start < NOW() - INTERVAL '1 day'`).catch(() => undefined);
  }
  return (rows[0]?.count ?? 1) <= limit;
}

function toContext(row: ClientRow, origin: string | null): PublicClientContext {
  return {
    id: row.id,
    publicId: row.public_id,
    kind: row.kind,
    allowedOrigin: origin,
    requestsPerMinute: row.requests_per_minute,
  };
}
