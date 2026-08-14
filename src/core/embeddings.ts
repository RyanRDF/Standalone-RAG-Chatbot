/**
 * Turning text into vectors, and vectors into something pgvector accepts.
 *
 * A single visitor message can need the same embedding twice — once to look in
 * the cache, once to search the knowledge base — so requests go through an
 * `Embedder` that remembers what it has already embedded. One request, one API
 * call per distinct string.
 */

import { CONFIG } from '@/core/config';
import { recordUsage } from '@/core/token-usage';

/** Embed `text`, labelling the call with `purpose` in the token log. */
export type Embedder = (text: string, purpose: string) => Promise<number[]>;

/**
 * Embed one string through the OpenAI API.
 *
 * @throws when the key is missing, the API fails, or the vector has the wrong
 *   shape. Callers decide whether that is fatal.
 */
export async function embed(text: string, purpose = 'embedding'): Promise<number[]> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) {
    throw new Error('OPENAI_API_KEY is not set');
  }

  const response = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: CONFIG.model.embedding,
      // ~8000 chars keeps us inside the 8191-token input limit.
      input: text.slice(0, 8000),
    }),
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`OpenAI embeddings API error (${response.status}): ${body.slice(0, 200)}`);
  }

  const data = await response.json();
  const vector: number[] | undefined = data?.data?.[0]?.embedding;

  recordUsage({
    purpose,
    model: CONFIG.model.embedding,
    inputTokens: data?.usage?.prompt_tokens ?? 0,
    outputTokens: 0, // embeddings produce no completion tokens
  });

  if (!Array.isArray(vector) || vector.length !== CONFIG.model.embeddingDimensions) {
    throw new Error(
      `Expected a ${CONFIG.model.embeddingDimensions}-dimension vector, got ${vector?.length ?? 'none'}`
    );
  }

  return vector;
}

/**
 * An `Embedder` that calls the API at most once per distinct string.
 * Create one per request and pass it down; do not share it between requests.
 */
export function createEmbedder(): Embedder {
  const inFlight = new Map<string, Promise<number[]>>();

  return (text, purpose) => {
    const existing = inFlight.get(text);
    if (existing) return existing;

    const pending = embed(text, purpose);
    inFlight.set(text, pending);
    return pending;
  };
}

/** Format a vector as a pgvector literal: `[0.1,-0.3,...]`. */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(',')}]`;
}
