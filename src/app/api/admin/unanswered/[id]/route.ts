/**
 * Acting on a single unanswered question.
 *
 *   POST  /api/admin/unanswered/42   answer it — writes a knowledge entry
 *                                    { title, content, category?, alsoRelated? }
 *   PATCH /api/admin/unanswered/42   dismiss it
 *
 * Answering closes the loop: the entry goes into the knowledge base, the
 * question is marked answered, and the cached "I don't have that information"
 * reply is dropped so the next visitor gets the real answer.
 */

import { NextResponse, type NextRequest } from 'next/server';
import { requireAdmin } from '@/server/auth';
import { createKnowledge } from '@/core/knowledge';
import { invalidateCachedResponse } from '@/core/cache';
import { isRelated } from '@/core/unanswered';
import {
  dismissQuestion,
  getQuestion,
  listOpenQuestions,
  markAnswered,
} from '@/core/unanswered-store';

const TITLE_MAX = 200;
const CONTENT_MAX = 5000;

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  const id = await parseId(context);
  if (id === null) {
    return NextResponse.json({ error: 'Invalid question id.' }, { status: 400 });
  }

  try {
    const question = await getQuestion(id);
    if (!question) {
      return NextResponse.json({ error: 'Question not found.' }, { status: 404 });
    }
    if (question.status === 'answered') {
      // Guards against a double submit creating two identical entries.
      return NextResponse.json({ error: 'This question is already answered.' }, { status: 409 });
    }

    const body = await request.json();
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const content = typeof body.content === 'string' ? body.content.trim() : '';
    const category = typeof body.category === 'string' ? body.category.trim() : '';

    const invalid = validate(title, content);
    if (invalid) return NextResponse.json(invalid, { status: 400 });

    // Order matters. The knowledge entry is written first: if the status update
    // then fails, the answer is live and the question simply stays in the review
    // list, which is a far better outcome than the reverse.
    const entry = await createKnowledge({ title, content, category: category || null });
    await markAnswered([id]);

    if (body.alsoRelated === true) {
      await closeRelatedQuestions(id, question.normalized_text);
    }

    await invalidateCachedResponse(question.normalized_text);

    return NextResponse.json({
      entry,
      // Surfaced so the dashboard can warn instead of silently shipping an
      // entry the bot will never retrieve.
      embedded: entry.hasEmbedding,
    });
  } catch (error) {
    console.error('[api] answering question failed:', error);
    return NextResponse.json({ error: 'Could not save the answer.' }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const denied = await requireAdmin(request);
  if (denied) return denied;

  const id = await parseId(context);
  if (id === null) {
    return NextResponse.json({ error: 'Invalid question id.' }, { status: 400 });
  }

  try {
    const result = await dismissQuestion(id);

    if (result === 'not_found') {
      return NextResponse.json({ error: 'Question not found.' }, { status: 404 });
    }
    if (result === 'already_dismissed') {
      return NextResponse.json({ error: 'Already dismissed.' }, { status: 409 });
    }

    return NextResponse.json({ dismissed: true });
  } catch (error) {
    console.error('[api] dismissing question failed:', error);
    return NextResponse.json({ error: 'Could not dismiss the question.' }, { status: 500 });
  }
}

/**
 * Mark other open questions answered when they ask the same thing in different
 * words. Non-fatal: the answer is already saved.
 */
async function closeRelatedQuestions(id: number, normalizedText: string): Promise<void> {
  try {
    const open = await listOpenQuestions(id);
    const relatedIds = open
      .filter((row) => isRelated(normalizedText, row.normalized_text))
      .map((row) => row.id);

    if (relatedIds.length > 0) {
      await markAnswered(relatedIds);
      console.log(`[unanswered] also closed ${relatedIds.length} related question(s)`);
    }
  } catch (error) {
    console.error('[unanswered] closing related questions failed (ignored):', error);
  }
}

function validate(title: string, content: string): { error: string; field: string } | null {
  if (title.length === 0) return { error: 'Title is required.', field: 'title' };
  if (title.length > TITLE_MAX) {
    return { error: `Title must be at most ${TITLE_MAX} characters.`, field: 'title' };
  }
  if (content.length === 0) return { error: 'Answer is required.', field: 'content' };
  if (content.length > CONTENT_MAX) {
    return { error: `Answer must be at most ${CONTENT_MAX} characters.`, field: 'content' };
  }
  return null;
}

async function parseId(context: RouteContext): Promise<number | null> {
  const { id } = await context.params;
  const parsed = Number.parseInt(id, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}
