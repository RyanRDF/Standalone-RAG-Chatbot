/**
 * Semantic-cache monitoring.
 *
 *   GET    /api/admin/cache   statistics for the dashboard
 *   DELETE /api/admin/cache   empty the cache (both layers)
 *
 * Clear the cache after a bulk knowledge-base change, otherwise answers written
 * from the old content keep being served until they expire.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/server/auth';
import { clearCache, getCacheStats } from '@/core/cache';

export async function GET(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  try {
    return NextResponse.json(await getCacheStats());
  } catch (error) {
    console.error('[api] reading cache stats failed:', error);
    return NextResponse.json({ error: 'Could not read cache statistics.' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  try {
    const deleted = await clearCache();
    console.log(`[admin] cache cleared (${deleted} entries)`);
    return NextResponse.json({ deleted });
  } catch (error) {
    console.error('[api] clearing cache failed:', error);
    return NextResponse.json({ error: 'Could not clear the cache.' }, { status: 500 });
  }
}
