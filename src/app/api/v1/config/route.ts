import { NextResponse } from 'next/server';
import { getPublishedConfiguration, publicConfiguration } from '@/core/configuration';
import { getEnvironmentProviderStatus } from '@/core/provider-registry';
import pool from '@/core/db';

export async function GET() {
  const published = await getPublishedConfiguration();
  const environment = getEnvironmentProviderStatus();
  let modelsReady = environment.available;
  if (!modelsReady) {
    const profiles = await pool.query<{ count:number }>(
      `SELECT COUNT(DISTINCT mp.capability)::int AS count FROM model_profiles mp
       JOIN provider_connections pc ON pc.id=mp.provider_connection_id
       WHERE pc.is_active=TRUE AND mp.is_active=TRUE AND mp.capability IN ('answer','embedding')`
    );
    modelsReady = (profiles.rows[0]?.count ?? 0) === 2;
  }
  return NextResponse.json({
    ...publicConfiguration(published),
    ready: published.status === 'published' && modelsReady,
  }, {
    headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300', 'Access-Control-Allow-Origin': '*' },
  });
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400' } });
}
