/**
 * Vector retrieval: find the knowledge-base entries that answer a question.
 *
 * The question is embedded once, then compared against every stored entry with
 * pgvector's cosine-distance operator (`<=>`). Only entries above a similarity
 * threshold are handed to the model, so an unrelated question retrieves nothing
 * and the model is told plainly that it has no source material.
 *
 * Two thresholds, not one
 * -----------------------
 * A question asked in a language the knowledge base is not written in scores
 * systematically lower — an English question against Indonesian entries lands
 * around 0.35–0.5 even when the answer is right there. A single threshold tuned
 * for precision therefore makes the bot look empty-headed in its second
 * language.
 *
 * So retrieval runs in two passes. The first keeps entries at or above
 * `minSimilarity`. Only when that finds nothing does a second pass accept
 * entries down to `fallbackMinSimilarity`, flagged as a weak match in the log.
 * Set the two values equal to switch the second pass off.
 */

import pool from '@/core/db';
import { CONFIG } from '@/core/config';
import { toVectorLiteral, type Embedder } from '@/core/embeddings';

/** One knowledge-base entry that matched the question. */
export interface RetrievedEntry {
  id: number;
  title: string;
  content: string;
  category: string | null;
  /** Cosine similarity to the question, 0–1. Higher is closer. */
  similarity: number;
}

export interface RetrievalResult {
  entries: RetrievedEntry[];
  /** The entries rendered for the system prompt; empty when nothing matched. */
  formatted: string;
  /** Best similarity seen, including entries below the threshold. */
  topSimilarity: number;
  /** True when only the fallback threshold produced matches. */
  weak: boolean;
}

/**
 * Retrieve the entries most relevant to `question`.
 *
 * @param embed request-scoped embedder — reuses the vector if the cache lookup
 *   already embedded this exact string.
 * @throws when embedding or the query fails. The caller answers without
 *   knowledge rather than failing the whole request.
 */
export async function retrieveKnowledge(
  question: string,
  embed: Embedder
): Promise<RetrievalResult> {
  const vector = await embed(question, 'rag-embedding');

  const { rows } = await pool.query<RetrievedEntry>(
    `SELECT id, title, content, category,
            1 - (embedding <=> $1::vector) AS similarity
       FROM chatbot_knowledge
      WHERE is_active = TRUE
        AND embedding IS NOT NULL
      ORDER BY embedding <=> $1::vector
      LIMIT $2`,
    [toVectorLiteral(vector), CONFIG.retrieval.maxResults]
  );

  const { minSimilarity, fallbackMinSimilarity } = CONFIG.retrieval;

  let entries = rows.filter((row) => row.similarity >= minSimilarity);
  let weak = false;

  if (entries.length === 0 && fallbackMinSimilarity < minSimilarity) {
    entries = rows.filter((row) => row.similarity >= fallbackMinSimilarity);
    weak = entries.length > 0;
  }

  const topSimilarity = rows.length > 0 ? rows[0].similarity : 0;

  console.log(
    `[rag] ${rows.length} candidates, ${entries.length} kept` +
      `${weak ? ' (weak — fallback threshold)' : ''}, top=${topSimilarity.toFixed(3)}`
  );

  return { entries, formatted: formatEntries(entries), topSimilarity, weak };
}

/**
 * Render entries as the source-material block of the system prompt, grouped by
 * category and truncated so a long document cannot blow up the token budget.
 *
 *   [Opening hours]
 *   - Weekday hours: We are open 08:00–17:00 Monday to Friday...
 */
function formatEntries(entries: RetrievedEntry[]): string {
  if (entries.length === 0) return '';

  const byCategory = new Map<string, string[]>();

  for (const entry of entries) {
    const category = entry.category || 'General';
    const snippet = truncate(entry.content, CONFIG.retrieval.maxSnippetChars);
    const lines = byCategory.get(category) ?? [];
    lines.push(`- ${entry.title}: ${snippet}`);
    byCategory.set(category, lines);
  }

  return [...byCategory]
    .map(([category, lines]) => `\n[${category}]\n${lines.join('\n')}\n`)
    .join('');
}

function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars - 3).trimEnd()}...`;
}
