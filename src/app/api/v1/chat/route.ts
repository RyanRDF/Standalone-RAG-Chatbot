import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { answerChatV1 } from '@/core/chat-v1';
import type { ChatResponseV1 } from '@/core/v1-types';
import { authenticatePublicClient, withCors } from '@/server/public-auth';
import { log } from '@/server/logger';
import pool from '@/core/db';

const PUBLIC_ERROR = 'The chat service is temporarily unavailable. Please try again.';

const RequestSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  conversation: z
    .object({ id: z.string().uuid(), token: z.string().min(20) })
    .optional(),
  clientMessageId: z.string().max(160).optional(),
  locale: z.enum(['id', 'en']).optional(),
  stream: z.boolean().optional(),
});

export async function POST(request: NextRequest) {
  const access = await authenticatePublicClient(request);
  if (access.denied) return access.denied;
  const parsed = RequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return withCors(
      NextResponse.json({ error: 'A valid message and optional conversation token are required.' }, { status: 400 }),
      access.client
    );
  }

  const wantsStream = parsed.data.stream === true || request.headers.get('accept')?.includes('text/event-stream');
  if (!wantsStream) {
    try {
      const result = await answerChatV1({ ...parsed.data, apiClientId: access.client.id });
      return withCors(NextResponse.json(result), access.client);
    } catch (error) {
      log('error', 'public_chat.failed', {
        mode: 'json',
        error: error instanceof Error ? error.message : String(error),
      });
      return withCors(
        NextResponse.json({ error: PUBLIC_ERROR }, { status: 500 }),
        access.client
      );
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        send('start', { version: '1' });
        send('status', { stage: 'retrieving' });
        const result = await answerChatV1({ ...parsed.data, apiClientId: access.client.id });
        send('status', { stage: 'drafting' });
        for (const chunk of splitText(result.answer.markdown, 64)) send('text_delta', { text: chunk });
        for (const citation of result.citations) send('citation', citation);
        for (const media of result.media) send('media', media);
        send('finish', result);
      } catch (error) {
        log('error', 'public_chat.failed', {
          mode: 'stream',
          error: error instanceof Error ? error.message : String(error),
        });
        send('error', { message: PUBLIC_ERROR });
      } finally {
        controller.close();
      }
    },
  });
  return withCors(
    new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
      },
    }),
    access.client
  );
}

export async function OPTIONS(request: NextRequest) {
  const origin = request.headers.get('origin');
  if (!origin) return new Response(null, { status: 204 });
  const allowed = await pool.query(
    `SELECT 1 FROM api_clients
      WHERE kind = 'browser' AND is_active = TRUE AND allowed_origins @> $1::jsonb LIMIT 1`,
    [JSON.stringify([origin])]
  );
  if (!allowed.rowCount && origin !== request.nextUrl.origin) return new Response(null, { status: 403 });
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Chat-Client, X-Conversation-Token',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    },
  });
}

function splitText(value: string, size: number): string[] {
  const result: string[] = [];
  for (let index = 0; index < value.length; index += size) result.push(value.slice(index, index + size));
  return result;
}

export type { ChatResponseV1 };
