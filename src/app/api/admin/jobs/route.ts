import { NextResponse, type NextRequest } from 'next/server';
import pool from '@/core/db';
import { requirePermission } from '@/server/auth';

export async function GET(request: NextRequest) {
  const access = await requirePermission(request, 'view');
  if (access.denied) return access.denied;
  const jobs = await pool.query(
    `SELECT ij.id, ij.status, ij.attempts, ij.progress, ij.error, ij.created_at, ij.updated_at,
            ks.title AS source_title
       FROM ingestion_jobs ij
       JOIN source_versions sv ON sv.id = ij.source_version_id
       JOIN knowledge_sources ks ON ks.id = sv.source_id
      ORDER BY ij.created_at DESC
      LIMIT 100`
  );
  const usage = await pool.query(
    `SELECT stage, model, COUNT(*)::int AS calls,
            COALESCE(SUM(input_tokens), 0)::int AS input_tokens,
            COALESCE(SUM(output_tokens), 0)::int AS output_tokens,
            COALESCE(AVG(latency_ms), 0)::int AS average_latency_ms
       FROM usage_events
      WHERE created_at > NOW() - INTERVAL '30 days'
      GROUP BY stage, model
      ORDER BY stage, model`
  );
  return NextResponse.json({ jobs: jobs.rows, usage: usage.rows });
}
