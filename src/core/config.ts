/**
 * Every tunable value in one place, all of it read from the environment.
 *
 * Nothing else in `core/` touches `process.env`, so this file is the whole
 * surface you need to review when adapting the bot to a new site.
 */

function str(name: string, fallback: string): string {
  const value = process.env[name];
  return value === undefined || value.trim() === '' ? fallback : value.trim();
}

function num(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseFloat(process.env[name] ?? '');
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function bool(name: string, fallback: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === undefined || value === '') return fallback;
  return value === 'true' || value === '1' || value === 'yes';
}

/** The two languages the bot detects and replies in. */
export type Language = 'id' | 'en';

export const CONFIG = {
  /** Who the bot is. Rendered into the system prompt and the widget header. */
  bot: {
    name: str('BOT_NAME', 'Virtual Assistant'),
    organization: str('BOT_ORGANIZATION', 'our organization'),
    description: str('BOT_DESCRIPTION', ''),
    /** Where to send visitors when the knowledge base falls short. */
    contact: str('BOT_CONTACT', 'contact us directly'),
    /** IANA zone used to answer date/time questions. */
    timezone: str('BOT_TIMEZONE', 'Asia/Jakarta'),
    /** Reply language when the visitor's language cannot be determined. */
    defaultLanguage: (str('BOT_DEFAULT_LANGUAGE', 'en') === 'id' ? 'id' : 'en') as Language,
    /** Free-form extra system-prompt rules, one per line. */
    extraRules: str('BOT_EXTRA_RULES', ''),
  },

  /** Widget appearance and copy. Presentation only — never sent to the model. */
  widget: {
    accentColor: str('BOT_ACCENT_COLOR', '#2563eb'),
    welcomeMessage: str('BOT_WELCOME_MESSAGE', 'Hi! How can I help you today?'),
    placeholder: str('BOT_INPUT_PLACEHOLDER', 'Type your question...'),
    /** Starter questions, pipe-separated in the environment. */
    suggestions: str('BOT_SUGGESTIONS', '')
      .split('|')
      .map((suggestion) => suggestion.trim())
      .filter(Boolean),
  },

  /** OpenAI models and generation limits. */
  model: {
    chat: str('OPENAI_MODEL', 'gpt-4o-mini'),
    embedding: str('OPENAI_EMBEDDING_MODEL', 'text-embedding-3-small'),
    /** text-embedding-3-small / -large(1536). Change together with the schema. */
    embeddingDimensions: 1536,
    maxOutputTokens: num('MAX_OUTPUT_TOKENS', 500, 64, 4096),
    temperature: num('TEMPERATURE', 0.3, 0, 2),
  },

  /** pgvector retrieval. See `core/retrieval.ts`. */
  retrieval: {
    maxResults: num('RAG_MAX_RESULTS', 5, 1, 20),
    maxSnippetChars: num('RAG_MAX_SNIPPET_CHARS', 600, 100, 4000),
    minSimilarity: num('RAG_MIN_SIMILARITY', 0.5, 0, 1),
    /** Second-pass threshold, used only when the first pass finds nothing. */
    fallbackMinSimilarity: num('RAG_FALLBACK_MIN_SIMILARITY', 0.35, 0, 1),
  },

  /** Semantic cache. See `core/cache.ts`. */
  cache: {
    ttlHours: num('CACHE_TTL_HOURS', 24, 1, 24 * 365),
    /** Asks required before an entry is served from cache. 1 = serve immediately. */
    minFrequency: Math.round(num('CACHE_MIN_FREQUENCY', 1, 1, 1000)),
    /** Cosine similarity above which two questions count as the same question. */
    similarityThreshold: num('CACHE_SIMILARITY_THRESHOLD', 0.95, 0, 1),
    maxMemoryEntries: Math.round(num('CACHE_MAX_MEMORY_ENTRIES', 500, 0, 100_000)),
  },

  /** Conversation turns (user + assistant pairs) kept verbatim in the prompt. */
  maxHistoryPairs: Math.round(num('MAX_HISTORY_PAIRS', 3, 0, 20)),

  /** Longest message accepted from a visitor, in characters. */
  maxMessageChars: Math.round(num('MAX_MESSAGE_CHARS', 1000, 100, 10_000)),

  guardrailsEnabled: bool('GUARDRAILS_ENABLED', true),
  captureUnanswered: bool('CAPTURE_UNANSWERED', true),
  logTokenUsage: bool('LOG_TOKEN_USAGE', true),
} as const;

/** True when an OpenAI key is present; without it the bot cannot answer. */
export function hasApiKey(): boolean {
  return !!process.env.OPENAI_API_KEY;
}
