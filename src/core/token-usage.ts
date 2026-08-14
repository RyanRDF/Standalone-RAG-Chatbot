/**
 * Token accounting for every OpenAI call, so the cost of a single visitor
 * message is visible in the server log:
 *
 *   [tokens] rag-embedding  text-embedding-3-small  in=18    out=0
 *   [tokens] answer         gpt-4o-mini             in=982   out=147
 *   [tokens] TOTAL (2 calls)                        in=1000  out=147  = 1147
 *
 * `recordUsage` logs one line per call. `trackRequest` wraps a whole request so
 * the calls made inside it — including ones made deep in other modules — are
 * collected through AsyncLocalStorage and summarised at the end.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { CONFIG } from '@/core/config';

export interface TokenUsage {
  /** Pipeline stage: 'cache-embedding', 'rag-embedding', 'answer', 'translation'. */
  purpose: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
}

const requestUsage = new AsyncLocalStorage<TokenUsage[]>();

/** Record one OpenAI call. Called by `embeddings.ts` and `provider.ts`. */
export function recordUsage(usage: TokenUsage): void {
  if (!CONFIG.logTokenUsage) return;

  console.log(
    `[tokens] ${usage.purpose.padEnd(16)} ${usage.model.padEnd(24)} ` +
      `in=${usage.inputTokens} out=${usage.outputTokens}`
  );
  requestUsage.getStore()?.push(usage);
}

/** Run `handler`, then print a summary of the OpenAI calls it made. */
export async function trackRequest<T>(handler: () => Promise<T>): Promise<T> {
  if (!CONFIG.logTokenUsage) return handler();

  const calls: TokenUsage[] = [];
  try {
    return await requestUsage.run(calls, handler);
  } finally {
    logSummary(calls);
  }
}

function logSummary(calls: TokenUsage[]): void {
  // Cache hits, guardrail blocks and date answers make no API calls at all.
  if (calls.length === 0) return;

  const input = calls.reduce((sum, call) => sum + call.inputTokens, 0);
  const output = calls.reduce((sum, call) => sum + call.outputTokens, 0);

  console.log(
    `[tokens] TOTAL (${calls.length} call${calls.length === 1 ? '' : 's'})`.padEnd(41) +
      ` in=${input} out=${output}  = ${input + output}`
  );
}
