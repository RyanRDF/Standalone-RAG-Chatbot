-- ---------------------------------------------------------------------------
-- Standalone vector-RAG chatbot — complete schema (3 tables).
--
--   psql "$DATABASE_URL" -f database/schema.sql
--
-- Requires the pgvector extension (https://github.com/pgvector/pgvector).
-- Everything is IF NOT EXISTS, so it is safe to re-run.
-- ---------------------------------------------------------------------------

CREATE EXTENSION IF NOT EXISTS vector;

-- ---------------------------------------------------------------------------
-- 1. Knowledge base — the documents the bot answers from.
--
-- `embedding` is filled on every create/update through the admin dashboard.
-- Rows imported by other means need `npm run db:embed` before they can be
-- retrieved: retrieval skips rows where embedding IS NULL.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chatbot_knowledge (
  id         SERIAL PRIMARY KEY,
  title      VARCHAR(255) NOT NULL,
  content    TEXT NOT NULL,
  category   VARCHAR(100),
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  embedding  vector(1536),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_knowledge_category ON chatbot_knowledge (category);
CREATE INDEX IF NOT EXISTS idx_knowledge_active   ON chatbot_knowledge (is_active);
-- HNSW index for fast cosine-distance search.
CREATE INDEX IF NOT EXISTS idx_knowledge_embedding
  ON chatbot_knowledge USING hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- 2. Semantic cache — answers reused instead of calling the model again.
--
-- ask_count : how often this question has been asked inside the current TTL
--             window. An entry is served only once it reaches
--             CACHE_MIN_FREQUENCY; the count resets when the entry expires.
-- hit_count : how often the cached answer has actually been served.
-- embedding : the question's vector, used for paraphrase matching.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS chatbot_cache (
  id                SERIAL PRIMARY KEY,
  cache_key         VARCHAR(500) UNIQUE NOT NULL,
  original_question TEXT NOT NULL,
  response          TEXT NOT NULL,
  hit_count         INTEGER NOT NULL DEFAULT 0,
  ask_count         INTEGER NOT NULL DEFAULT 1,
  embedding         vector(1536),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at        TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_cache_expires ON chatbot_cache (expires_at);
CREATE INDEX IF NOT EXISTS idx_cache_embedding
  ON chatbot_cache USING hnsw (embedding vector_cosine_ops);

-- ---------------------------------------------------------------------------
-- 3. Unanswered questions — the feedback loop.
--
-- Questions the knowledge base could not answer, grouped by `normalized_text`
-- so repeats increment `frequency` instead of creating duplicate rows. The
-- partial unique index covers only status='new', so a question identical to an
-- already-answered or dismissed one starts a fresh row.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS unanswered_questions (
  id              SERIAL PRIMARY KEY,
  question_text   VARCHAR(1000) NOT NULL,
  normalized_text TEXT NOT NULL,
  language        VARCHAR(10) NOT NULL DEFAULT 'unknown'
                    CHECK (language IN ('id', 'en', 'unknown')),
  status          VARCHAR(20) NOT NULL DEFAULT 'new'
                    CHECK (status IN ('new', 'answered', 'dismissed')),
  capture_reason  VARCHAR(24) NOT NULL DEFAULT 'retrieval'
                    CHECK (capture_reason IN ('retrieval', 'deflection', 'retrieval+deflection')),
  frequency       INTEGER NOT NULL DEFAULT 1,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at     TIMESTAMPTZ,
  dismissed_at    TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_unanswered_new_normalized
  ON unanswered_questions (normalized_text)
  WHERE status = 'new';

CREATE INDEX IF NOT EXISTS idx_unanswered_status    ON unanswered_questions (status);
CREATE INDEX IF NOT EXISTS idx_unanswered_last_seen ON unanswered_questions (last_seen_at DESC);
