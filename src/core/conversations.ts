import { randomUUID } from 'node:crypto';
import pool from '@/core/db';
import { opaqueToken, sha256 } from '@/server/secrets';
import type { ChatResponseV1 } from '@/core/v1-types';

export interface ConversationContext {
  id: string;
  rawToken?: string;
  expiresAt: Date;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
}

export async function resolveConversation(input: {
  conversation?: { id?: string; token?: string };
  retentionDays: number;
  locale: string;
  apiClientId: string | null;
}): Promise<ConversationContext | null> {
  if (input.retentionDays === 0) return null;

  if (input.conversation?.id || input.conversation?.token) {
    if (!input.conversation.id || !input.conversation.token) throw new Error('Both conversation id and token are required.');
    const { rows } = await pool.query<{ id: string; token_hash: string; expires_at: Date }>(
      `SELECT id, token_hash, expires_at FROM conversations WHERE id = $1 AND expires_at > NOW()`,
      [input.conversation.id]
    );
    if (!rows[0] || rows[0].token_hash !== sha256(input.conversation.token)) {
      throw new Error('Conversation is invalid or has expired.');
    }
    const history = await loadHistory(rows[0].id);
    return { id: rows[0].id, expiresAt: rows[0].expires_at, history };
  }

  const rawToken = opaqueToken();
  const expiresAt = new Date(Date.now() + input.retentionDays * 24 * 60 * 60 * 1000);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO conversations (token_hash, api_client_id, locale, expires_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [sha256(rawToken), input.apiClientId, input.locale, expiresAt]
  );
  return { id: rows[0].id, rawToken, expiresAt, history: [] };
}

async function loadHistory(conversationId: string) {
  const { rows } = await pool.query<{ role: 'user' | 'assistant'; content: string }>(
    `SELECT role, content FROM messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 40`,
    [conversationId]
  );
  return rows.reverse();
}

export async function storeExchange(input: {
  conversation: ConversationContext | null;
  question: string;
  response: ChatResponseV1;
}): Promise<string> {
  const assistantId = input.response.messageId || randomUUID();
  if (!input.conversation) return assistantId;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO messages (conversation_id, role, content) VALUES ($1, 'user', $2)`,
      [input.conversation.id, input.question]
    );
    const responseWithoutToken = {
      ...input.response,
      conversation: input.response.conversation
        ? { ...input.response.conversation, token: undefined }
        : undefined,
    };
    await client.query(
      `INSERT INTO messages (id, conversation_id, role, content, response_payload)
       VALUES ($1, $2, 'assistant', $3, $4::jsonb)`,
      [assistantId, input.conversation.id, input.response.answer.markdown, JSON.stringify(responseWithoutToken)]
    );
    await client.query(`UPDATE conversations SET updated_at = NOW() WHERE id = $1`, [input.conversation.id]);
    await client.query('COMMIT');
    return assistantId;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function deleteConversation(id: string, token: string): Promise<boolean> {
  const result = await pool.query(
    `DELETE FROM conversations WHERE id = $1 AND token_hash = $2`,
    [id, sha256(token)]
  );
  return !!result.rowCount;
}

export async function purgeExpiredConversations(): Promise<number> {
  const result = await pool.query(`DELETE FROM conversations WHERE expires_at <= NOW()`);
  return result.rowCount ?? 0;
}
