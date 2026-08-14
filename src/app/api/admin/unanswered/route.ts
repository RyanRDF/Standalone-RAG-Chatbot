/**
 * GET /api/admin/unanswered?status=&search=
 *
 * Questions the knowledge base could not answer. Omitting `status` returns the
 * review list — everything except dismissed. `all` returns everything.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/server/auth';
import { listUnanswered, type ListFilters } from '@/core/unanswered-store';

const VALID_STATUSES = ['new', 'answered', 'dismissed', 'all'] as const;

export async function GET(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  const rawStatus = request.nextUrl.searchParams.get('status')?.trim();

  if (rawStatus && !VALID_STATUSES.includes(rawStatus as (typeof VALID_STATUSES)[number])) {
    return NextResponse.json(
      { error: `status must be one of: ${VALID_STATUSES.join(', ')}` },
      { status: 400 }
    );
  }

  try {
    const result = await listUnanswered({
      status: (rawStatus as ListFilters['status']) || undefined,
      search: request.nextUrl.searchParams.get('search') || undefined,
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error('[api] listing unanswered questions failed:', error);
    return NextResponse.json({ error: 'Could not load the questions.' }, { status: 500 });
  }
}
