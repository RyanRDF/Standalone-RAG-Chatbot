/**
 * The chat pipeline — one visitor message in, one reply out.
 *
 * Plain TypeScript with no framework imports, so the HTTP layer above it is a
 * thin wrapper (see `src/app/api/chat/route.ts`) and the same function works
 * from a script, a test, or a different server.
 *
 * Order matters, and the order is cheapest-first. Everything that can answer
 * without calling a model is tried before anything that costs money:
 *
 *   1. small talk    — recognised, so "hi" is never filed as unanswered
 *   2. guardrails    — refuse abuse before it reaches the API
 *   3. clock         — date/time questions answered from the server clock
 *   4. cache         — an identical or near-identical question already answered
 *   5. retrieval     — pgvector search for source material          (1 embedding)
 *   6. generation    — the model writes the reply                   (1 completion)
 *   7. language fix  — reply in the wrong language gets translated  (0–1 completion)
 *   8. bookkeeping   — cache the answer, or file it for review
 *
 * A visitor asking a common question hits step 4 and costs nothing.
 */

import { CONFIG, hasApiKey } from '@/core/config';
import { createEmbedder, type Embedder } from '@/core/embeddings';
import { byLanguage, detectLanguage, type DetectedLanguage } from '@/core/language';
import { checkGuardrails } from '@/core/guardrails';
import { detectSmallTalk } from '@/core/smalltalk';
import { answerDateTimeQuestion } from '@/core/datetime';
import { lookupCachedResponse, storeCachedResponse } from '@/core/cache';
import { retrieveKnowledge } from '@/core/retrieval';
import { buildSystemPrompt, summarizeHistory, type ChatMessage } from '@/core/prompt';
import { generateReply } from '@/core/provider';
import { assessAnswer } from '@/core/unanswered';
import { captureUnanswered } from '@/core/unanswered-store';
import { trackRequest } from '@/core/token-usage';

export type { ChatMessage };

export interface ChatRequest {
  message: string;
  /** Prior turns, oldest first. The welcome message should not be included. */
  history?: ChatMessage[];
}

export interface ChatResponse {
  reply: string;
  /** Which stage produced the reply — handy for debugging and analytics. */
  source: 'cache' | 'clock' | 'guardrail' | 'model' | 'error';
}

/** Run the pipeline, logging the token cost of the whole request. */
export function handleChat(request: ChatRequest): Promise<ChatResponse> {
  return trackRequest(() => runPipeline(request));
}

async function runPipeline({ message, history = [] }: ChatRequest): Promise<ChatResponse> {
  const question = message.trim();
  const language = detectLanguage(question);

  if (!question) {
    return { reply: errorText(language), source: 'error' };
  }

  // 1. Small talk. High confidence means an anchored pattern matched the whole
  //    message, which leaves no room for a hidden instruction, so guardrails add
  //    nothing. Any confidence exempts the message from unanswered capture.
  const smallTalk = detectSmallTalk(question);

  // 2. Guardrails.
  if (smallTalk?.confidence !== 'high') {
    const blocked = checkGuardrails(question);
    if (blocked) {
      console.log(`[chat] blocked (${blocked.reason}): ${question.slice(0, 60)}`);
      return { reply: blocked.message, source: 'guardrail' };
    }
  }

  // 3. The clock. Never cached — the answer is wrong a minute later.
  const clockAnswer = answerDateTimeQuestion(question);
  if (clockAnswer) {
    return { reply: clockAnswer, source: 'clock' };
  }

  if (!hasApiKey()) {
    console.error('[chat] OPENAI_API_KEY is not set — cannot answer');
    return { reply: errorText(language), source: 'error' };
  }

  // One embedder per request: the question is embedded at most once even though
  // the cache, retrieval and the cache write all need its vector.
  const embed = createEmbedder();

  // 4. Cache.
  const cached = await lookupCachedResponse(question, embed);
  if (cached) {
    return { reply: cached, source: 'cache' };
  }

  try {
    // 5. Retrieval. Follow-ups like "and how much does it cost?" carry no
    //    subject of their own, so the previous question is folded into the
    //    search text.
    const searchText = buildSearchText(question, history);

    let knowledge = '';
    let matchCount = 0;
    try {
      const retrieved = await retrieveKnowledge(searchText, embed);
      knowledge = retrieved.formatted;
      matchCount = retrieved.entries.length;
    } catch (error) {
      // Answer from general knowledge rather than failing the request. Nothing
      // is captured for review, since retrieval never actually ran.
      console.error('[chat] retrieval failed (answering without source material):', error);
      matchCount = -1;
    }

    // 6. Generation.
    const systemPrompt = buildSystemPrompt(knowledge, language);
    const reply = await generateReply(systemPrompt, summarizeHistory(history), question);

    // 7. Language check. The prompt asks for the visitor's language, but a model
    //    handed source material in another one still slips into it sometimes.
    const finalReply = await enforceLanguage(reply, language);

    // 8. Bookkeeping — never let it break a reply the visitor already has.
    await recordOutcome({
      question,
      reply: finalReply,
      language,
      matchCount,
      isSmallTalk: smallTalk !== null,
      isFollowUp: history.length > 0,
      embed,
    });

    return { reply: finalReply, source: 'model' };
  } catch (error) {
    console.error('[chat] generation failed:', error);
    return { reply: errorText(language), source: 'error' };
  }
}

/**
 * Text used for the knowledge search: the current question plus the last couple
 * of visitor turns, so pronouns and elisions still retrieve something useful.
 */
function buildSearchText(question: string, history: ChatMessage[]): string {
  const recentQuestions = history
    .filter((entry) => entry.role === 'user')
    .slice(-2)
    .map((entry) => entry.content);

  return [...recentQuestions, question].join(' ');
}

/**
 * Translate the reply when it came back in the wrong language.
 *
 * One extra short completion, and only when the mismatch is unambiguous — worth
 * it, because the alternative is an English visitor receiving a paragraph they
 * cannot read, cached for the next 24 hours.
 */
async function enforceLanguage(reply: string, expected: DetectedLanguage): Promise<string> {
  if (expected === 'unknown') return reply;

  const actual = detectLanguage(reply);
  if (actual === 'unknown' || actual === expected) return reply;

  console.log(`[chat] reply language mismatch (want ${expected}, got ${actual}) — translating`);

  try {
    const target = expected === 'en' ? 'English' : 'Indonesian';
    const translated = await generateReply(
      `You are a translator. Translate the message into natural ${target}. Keep proper nouns, ` +
        `URLs, paths, numbers and times unchanged, and preserve the original formatting. ` +
        `Output only the translation.`,
      [],
      reply,
      { purpose: 'translation' }
    );
    return translated.trim() || reply;
  } catch (error) {
    console.error('[chat] translation failed (sending original):', error);
    return reply;
  }
}

/**
 * Cache a good answer, or file a bad one for review.
 *
 * These are two sides of one decision, so they live together. An answer the
 * knowledge base could not support must not be cached: it would serve the same
 * "I don't know" for the rest of the TTL and hide the question from the
 * frequency count that tells staff it is worth answering.
 */
async function recordOutcome(context: {
  question: string;
  reply: string;
  language: DetectedLanguage;
  /** Entries retrieved; -1 when retrieval itself failed. */
  matchCount: number;
  isSmallTalk: boolean;
  isFollowUp: boolean;
  embed: Embedder;
}): Promise<void> {
  const { question, reply, language, matchCount, isSmallTalk, isFollowUp, embed } = context;

  // Retrieval never ran, so there is nothing trustworthy to judge or store.
  if (matchCount < 0) return;

  const { captured, reason } = assessAnswer(matchCount, reply);

  if (captured && !isSmallTalk && CONFIG.captureUnanswered) {
    try {
      await captureUnanswered(question, language, reason);
      console.log(`[unanswered] captured (${reason}): ${question.slice(0, 60)}`);
    } catch (error) {
      console.error('[unanswered] capture failed (ignored):', error);
    }
  }

  // Follow-ups are excluded because their answers only make sense in context;
  // cached under the follow-up's own words they would mislead the next visitor.
  if (!captured && !isFollowUp) {
    try {
      await storeCachedResponse(question, reply, embed);
    } catch (error) {
      console.error('[cache] store failed (ignored):', error);
    }
  }
}

function errorText(language: DetectedLanguage): string {
  return byLanguage(language, {
    id: 'Mohon maaf, terjadi kendala saat memproses pesan Anda. Silakan coba lagi sebentar lagi.',
    en: 'Sorry, something went wrong while handling your message. Please try again in a moment.',
  });
}
