/** @deprecated Use POST /api/v1/chat. Retained for one migration release. */
import { NextResponse, type NextRequest } from 'next/server';
import { answerChatV1 } from '@/core/chat-v1';
import { log } from '@/server/logger';

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { message?: unknown } | null;
  if (typeof body?.message !== 'string' || !body.message.trim()) {
    return NextResponse.json({ error: 'message is required' }, { status: 400 });
  }
  try {
    const result = await answerChatV1({
      message: body.message,
      apiClientId: null,
      ephemeral: true,
    });
    return NextResponse.json({
      reply: result.answer.markdown,
      source:
        result.finishReason === 'cache'
          ? 'cache'
          : result.finishReason === 'blocked'
            ? 'guardrail'
            : result.finishReason === 'error'
              ? 'error'
              : 'model',
      citations: result.citations,
      media: result.media,
      deprecated: true,
    });
  } catch (error) {
    log('error', 'legacy_chat.failed', {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: 'The chat service is temporarily unavailable. Please try again.' },
      { status: 500 }
    );
  }
}
