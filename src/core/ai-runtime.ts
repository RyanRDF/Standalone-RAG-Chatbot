import { randomUUID } from 'node:crypto';
import { embed, embedMany, generateText, Output } from 'ai';
import { z } from 'zod';
import pool from '@/core/db';
import { resolveEmbeddingModel, resolveLanguageModel, resolveModerationProvider } from '@/core/provider-registry';

const AnswerOutputSchema = z.object({
  answerMarkdown: z.string().min(1).max(12000).describe('An answer containing only claims directly supported by the cited source evidence.'),
  citationIds: z.array(z.string().regex(/^S\d+$/)).max(20).describe('Only evidence IDs that directly support claims in the answer.'),
  detectedLocale: z.string().min(2).max(12),
  answerable: z.boolean().describe('True only when the evidence explicitly contains enough detail to answer the question without inference.'),
});

const RewriteOutputSchema = z.object({
  standaloneQuestion: z.string().min(1).max(2000),
});

export type AnswerOutput = z.infer<typeof AnswerOutputSchema>;

export async function generateGroundedAnswer(input: {
  instructions: string;
  prompt: string;
  requestId?: string;
}): Promise<{ output: AnswerOutput; modelId: string; profileKey: string }> {
  const resolved = await resolveLanguageModel('answer');
  const started = Date.now();
  const result = await generateText({
    model: resolved.model,
    instructions: input.instructions,
    prompt: input.prompt,
    output: Output.object({
      schema: AnswerOutputSchema,
      name: 'grounded_chatbot_answer',
      description: 'A grounded answer and the evidence identifiers it cites.',
    }),
    maxOutputTokens: resolved.maxOutputTokens,
    maxRetries: 1,
    providerOptions:
      resolved.providerKind === 'openai'
        ? {
            openai: {
              store: false,
            },
          }
        : undefined,
  });

  await recordUsage({
    requestId: input.requestId,
    stage: 'answer',
    provider: resolved.providerName,
    model: resolved.modelId,
    inputTokens: result.usage.inputTokens ?? 0,
    outputTokens: result.usage.outputTokens ?? 0,
    cachedTokens: result.usage.inputTokenDetails.cacheReadTokens ?? 0,
    latencyMs: Date.now() - started,
  });

  return { output: result.output, modelId: resolved.modelId, profileKey: resolved.profileKey };
}

export async function rewriteFollowUp(input: {
  question: string;
  recentMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  requestId?: string;
}): Promise<string> {
  const resolved = await resolveLanguageModel('answer');
  const started = Date.now();
  const transcript = input.recentMessages
    .slice(-6)
    .map((message) => `${message.role.toUpperCase()}: ${message.content.slice(0, 1200)}`)
    .join('\n');

  const result = await generateText({
    model: resolved.model,
    instructions:
      'Rewrite a context-dependent follow-up as one standalone search question. Preserve names, numbers and language. Do not answer it.',
    prompt: `CONVERSATION:\n${transcript}\n\nFOLLOW-UP:\n${input.question}`,
    output: Output.object({ schema: RewriteOutputSchema, name: 'standalone_search_question' }),
    maxOutputTokens: 160,
    maxRetries: 1,
    providerOptions:
      resolved.providerKind === 'openai' ? { openai: { store: false } } : undefined,
  });

  await recordUsage({
    requestId: input.requestId,
    stage: 'query-rewrite',
    provider: resolved.providerName,
    model: resolved.modelId,
    inputTokens: result.usage.inputTokens ?? 0,
    outputTokens: result.usage.outputTokens ?? 0,
    cachedTokens: result.usage.inputTokenDetails.cacheReadTokens ?? 0,
    latencyMs: Date.now() - started,
  });

  return result.output.standaloneQuestion.trim();
}

export async function embedText(value: string, requestId?: string): Promise<{
  embedding: number[];
  profileKey: string;
  dimensions: number;
  modelId: string;
}> {
  const resolved = await resolveEmbeddingModel();
  const started = Date.now();
  const result = await embed({ model: resolved.model, value });
  await recordUsage({
    requestId,
    stage: 'embedding',
    provider: resolved.providerName,
    model: resolved.modelId,
    inputTokens: result.usage.tokens ?? 0,
    outputTokens: 0,
    cachedTokens: 0,
    latencyMs: Date.now() - started,
  });
  return {
    embedding: result.embedding,
    profileKey: resolved.profileKey,
    dimensions: resolved.dimensions,
    modelId: resolved.modelId,
  };
}

export async function embedTexts(values: string[], requestId?: string): Promise<{
  embeddings: number[][];
  profileKey: string;
  dimensions: number;
  modelId: string;
}> {
  const resolved = await resolveEmbeddingModel();
  const started = Date.now();
  const result = await embedMany({ model: resolved.model, values, maxParallelCalls: 3 });
  await recordUsage({
    requestId,
    stage: 'knowledge-embedding',
    provider: resolved.providerName,
    model: resolved.modelId,
    inputTokens: result.usage.tokens ?? 0,
    outputTokens: 0,
    cachedTokens: 0,
    latencyMs: Date.now() - started,
    metadata: { itemCount: values.length },
  });
  return {
    embeddings: result.embeddings,
    profileKey: resolved.profileKey,
    dimensions: resolved.dimensions,
    modelId: resolved.modelId,
  };
}

export async function describeImage(dataUrl: string, context: string): Promise<string> {
  const resolved = await resolveLanguageModel('vision');
  const result = await generateText({
    model: resolved.model,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'text',
            text:
              'Describe this source-document figure factually in one or two sentences for text retrieval. ' +
              'Transcribe important labels and numbers. Do not speculate. Nearby document context:\n' +
              context.slice(0, 3000),
          },
          { type: 'image', image: dataUrl },
        ],
      },
    ],
    maxOutputTokens: 220,
    maxRetries: 1,
    providerOptions:
      resolved.providerKind === 'openai' ? { openai: { store: false, imageDetail: 'low' } } : undefined,
  });
  return result.text.trim();
}

export async function moderateText(value: string): Promise<boolean> {
  try {
    const provider = await resolveModerationProvider();
    if (!provider) return false;
    const response = await fetch(provider.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${provider.apiKey}`, ...provider.headers },
      body: JSON.stringify({ model: 'omni-moderation-latest', input: value }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return false;
    const body = (await response.json()) as { results?: Array<{ flagged?: boolean }> };
    return body.results?.[0]?.flagged === true;
  } catch (error) {
    console.warn('[moderation] request failed; deterministic guardrails remain active', error);
    return false;
  }
}

async function recordUsage(input: {
  requestId?: string;
  stage: string;
  provider?: string;
  model?: string;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  latencyMs: number;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO usage_events
         (request_id, stage, provider, model, input_tokens, output_tokens, cached_tokens, latency_ms, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [
        input.requestId ?? randomUUID(),
        input.stage,
        input.provider ?? null,
        input.model ?? null,
        input.inputTokens,
        input.outputTokens,
        input.cachedTokens,
        input.latencyMs,
        JSON.stringify(input.metadata ?? {}),
      ]
    );
  } catch (error) {
    console.warn('[usage] could not persist usage event', error);
  }
}
