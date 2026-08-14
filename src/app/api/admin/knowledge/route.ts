/**
 * Knowledge-base CRUD for the dashboard.
 *
 *   GET    /api/admin/knowledge?category=&search=
 *   POST   /api/admin/knowledge          { title, content, category }
 *   PUT    /api/admin/knowledge          { id, ...fields to change }
 *   DELETE /api/admin/knowledge?id=1
 *
 * Writes re-embed the entry, so they take a second or so.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/server/auth';
import {
  createKnowledge,
  deleteKnowledge,
  listKnowledge,
  updateKnowledge,
} from '@/core/knowledge';

export async function GET(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  try {
    const params = request.nextUrl.searchParams;
    const result = await listKnowledge({
      category: params.get('category') || undefined,
      search: params.get('search') || undefined,
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error('[api] listing knowledge failed:', error);
    return NextResponse.json({ error: 'Could not load the knowledge base.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  try {
    const { title, content, category } = await request.json();

    if (!isFilled(title) || !isFilled(content)) {
      return NextResponse.json({ error: 'Title and content are required.' }, { status: 400 });
    }

    const entry = await createKnowledge({ title, content, category });
    return NextResponse.json({ entry });
  } catch (error) {
    console.error('[api] creating knowledge failed:', error);
    return NextResponse.json({ error: 'Could not save the entry.' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  try {
    const { id, title, content, category, isActive } = await request.json();

    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'A valid id is required.' }, { status: 400 });
    }

    const entry = await updateKnowledge(id, { title, content, category, isActive });
    if (!entry) {
      return NextResponse.json({ error: 'Entry not found.' }, { status: 404 });
    }

    return NextResponse.json({ entry });
  } catch (error) {
    console.error('[api] updating knowledge failed:', error);
    return NextResponse.json({ error: 'Could not update the entry.' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  try {
    const id = Number.parseInt(request.nextUrl.searchParams.get('id') ?? '', 10);
    if (!Number.isInteger(id) || id <= 0) {
      return NextResponse.json({ error: 'A valid id is required.' }, { status: 400 });
    }

    const deleted = await deleteKnowledge(id);
    if (!deleted) {
      return NextResponse.json({ error: 'Entry not found.' }, { status: 404 });
    }

    return NextResponse.json({ deleted: true });
  } catch (error) {
    console.error('[api] deleting knowledge failed:', error);
    return NextResponse.json({ error: 'Could not delete the entry.' }, { status: 500 });
  }
}

function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}
