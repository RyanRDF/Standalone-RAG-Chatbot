/**
 * The OpenAI chat-completions call.
 *
 * Isolated behind one function so swapping providers means editing this file
 * and nothing else: keep the signature, change the request body and the field
 * the reply is read from.
 */

import { CONFIG } from '@/core/config';
import { recordUsage } from '@/core/token-usage';
import type { ChatMessage } from '@/core/prompt';

export interface CompletionOptions {
  /** Stage label for the token log, e.g. 'answer' or 'translation'. */
  purpose?: string;
  /** Override the configured output limit for this call only. */
  maxTokens?: number;
}

/**
 * Generate a reply.
 *
 * @throws when the key is missing or the API returns a non-200. The caller
 *   turns that into a friendly error message for the visitor.
 */
export async function generateReply(
  systemPrompt: string,
  history: ChatMessage[],
  message: string,
  options: CompletionOptions = {}
): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set');
  }

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: CONFIG.model.chat,
      messages: [
        { role: 'system', content: systemPrompt },
        ...history,
        { role: 'user', content: message },
      ],
      max_completion_tokens: options.maxTokens ?? CONFIG.model.maxOutputTokens,
      temperature: CONFIG.model.temperature,
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI chat API error (${response.status}): ${body.slice(0, 200)}`);
  }

  const data = await response.json();

  recordUsage({
    purpose: options.purpose ?? 'answer',
    model: CONFIG.model.chat,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  });

  return data.choices?.[0]?.message?.content ?? '';
}
