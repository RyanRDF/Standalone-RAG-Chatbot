# Standalone configurable RAG chatbot

A self-hosted, dashboard-configurable knowledge assistant. One deployment represents one bot. Its identity, instructions, appearance, models, knowledge, access, retention, and publication history can be changed without editing source code.

The default answer/vision model is `gpt-4o-mini`; embeddings use `text-embedding-3-small`. There is no automatic expensive fallback. PostgreSQL + pgvector stores all application state, while original documents and extracted media remain in private server storage.

## Architecture

```text
Browser/server client -> Next.js API -> exact cache -> hybrid retrieval -> validated model answer
                              |              |                 |
                         PostgreSQL     pgvector + FTS     citations/media

Dashboard -> private upload -> PostgreSQL job -> worker -> Docling/OCR -> chunks/assets/embeddings
                                                   |
                                             review -> publish atomically
```

Docker Compose runs only four services: `web`, `worker`, `postgres`, and private `docling`. Redis, a message broker, MinIO, and a local LLM are not required.

## Quick start with Docker

1. Copy `.env.example` to `.env` and replace every placeholder secret. `OPENAI_API_KEY` is optional in production because an Owner can add an encrypted provider in the dashboard.
2. Start the deployment:

   ```bash
   docker compose up --build
   ```

3. Open `http://localhost:3000/setup` and create the first Owner using `SETUP_TOKEN`.
4. Open the dashboard, configure and publish the bot, upload sources, run/review ingestion, then publish ready sources.

Only `web` publishes a host port. PostgreSQL and Docling stay on the private Compose network. Back up the PostgreSQL and `app_data` volumes together.

## Local development

Requirements: Node 22+, PostgreSQL with pgvector, and Docling Serve for PDF/DOCX.

```bash
npm install
copy .env.example .env
npm run db:setup
npm run worker
npm run dev
```

Run the worker and web process in separate terminals. If `.env` contains `OPENAI_API_KEY`, development automatically exposes an ephemeral provider called “Development OpenAI”. Its key is never copied to the database or returned by an API. The default models can be overridden with `OPENAI_MODEL`, `OPENAI_EMBEDDING_MODEL`, and `OPENAI_VISION_MODEL`.

## Document ingestion

Supported v1 inputs are PDF (including scanned pages), DOCX, TXT, and Markdown, up to 50 MB by default.

1. The upload route verifies permission, extension, MIME/magic bytes, filename, size, and SHA-256 duplicate hash, then stores an opaque private path outside the web root.
2. A PostgreSQL job is created. Workers claim independently with `FOR UPDATE SKIP LOCKED`, so multiple workers cannot process the same job.
3. TXT/Markdown are parsed directly. PDF/DOCX use Docling for structure, OCR, tables, reading order, pages, figures, captions, and links.
4. Structure-aware chunks target about 700 tokens, retain headings/tables/figures, and use roughly 80 tokens of prose overlap.
5. Captions, OCR, and surrounding text describe figures; GPT-4o mini vision is called only when those signals are insufficient and the feature is enabled.
6. `text-embedding-3-small` embeds chunks in batches. Text, warnings, asset counts, and job state remain in review until an Admin/Owner publishes them.
7. Publishing creates a new knowledge generation transactionally and invalidates the exact cache. A failed job never replaces published data.

Source visibility is enforced on the server:

- `answer_only`: evidence can ground the answer, but identity, filename, page, citation, image, preview, and download remain hidden.
- `preview`: title/page citations, approved links, and extracted images may be returned.
- `download`: preview capabilities plus signed access to the original document.

The model cannot invent asset URLs. The server selects assets connected to cited chunks and creates short-lived signed URLs.

## Retrieval and answer algorithm

For an eligible question, the server optionally rewrites only ambiguous conversational follow-ups, then creates one embedding and runs two PostgreSQL searches in parallel:

- up to 30 semantic candidates via pgvector HNSW;
- up to 30 exact/lexical candidates via PostgreSQL full-text search.

Weighted Reciprocal Rank Fusion combines them:

```text
score = 0.7 / (60 + semantic_rank) + 0.3 / (60 + keyword_rank)
```

The retriever removes unpublished/duplicate/inaccessible rows, limits each source to three chunks, expands useful neighbors, and selects at most eight evidence blocks within a 6,000-token budget. These values are editable in the dashboard.

If evidence is under threshold, the answer model is not called. The configured no-answer response is returned and the question enters the unanswered queue. Otherwise GPT-4o mini receives the immutable safety/grounding envelope, published bot configuration, short server-owned history, labelled evidence (`S1`, `S2`, …), and the question. Structured output returns Markdown, citation IDs, locale, and answerability. The server rejects nonexistent citations, unsupported factual answers, unexpected locale, internal identifiers, and arbitrary URLs; it does not retry on a costlier model.

The cache is exact-only and defaults to 24 hours. Its key includes the normalized exact question, locale, model profile, configuration version, and knowledge generation. Conversation-dependent questions are not cached; signed media URLs are regenerated on each response.

## Dashboard and security

Configuration uses `draft -> preview/test -> publish`, with version history and rollback. Administrator instructions are inserted inside a fixed prompt envelope and cannot override evidence or secret-handling rules.

Roles:

- Owner: full access, team, secrets, clients, publication, and deletion.
- Admin: configuration, sources, integrations, team, and publication.
- Editor: drafts and source review; no publication/secrets.
- Viewer: read-only status and analytics.

Better Auth uses database sessions, `HttpOnly` cookies, disabled public registration, and Argon2id password hashing. Provider keys use AES-256-GCM with `APP_ENCRYPTION_KEY`; integration keys are shown once and only SHA-256 hashes are retained. Uploaded content is treated as untrusted data. Markdown/content rendering is kept non-executable, mutations require authenticated same-site sessions, sensitive routes are rate limited, and OpenAI requests use `store:false`.

## Public API

Create either a browser client with an exact origin allowlist or a server client with a revocable bearer key.

Endpoints:

- `GET /api/v1/config`
- `POST /api/v1/chat`
- `DELETE /api/v1/conversations/{id}`
- `POST /api/v1/feedback`
- signed image/preview/download routes under `/api/v1/assets/{id}`
- `GET /api/health`

JSON example:

```http
POST /api/v1/chat
Content-Type: application/json
X-Chat-Client: client_public_id

{
  "message": "What does the second section say?",
  "conversation": { "id": "optional", "token": "optional" },
  "clientMessageId": "optional-idempotency-id",
  "locale": "en",
  "stream": false
}
```

Server integrations instead send `Authorization: Bearer chat_sk_...`. Set `stream: true` for SSE events: `start`, `status`, `text_delta`, `citation`, `media`, `finish`, and `error`. Clients never submit arbitrary assistant history; the server owns the conversation and returns its opaque token. Anonymous retention defaults to seven days and is configurable from zero to thirty days.

For the reference React widget:

```tsx
<ChatWidget
  endpoint="https://bot.example.com/api/v1/chat"
  clientId="client_public_id"
/>
```

The compatibility `POST /api/chat` route remains for one migration release but is ephemeral and ignores client-provided history.

## Migrating the old project

The new schema is created beside the old three tables:

```bash
npm run db:setup
npm run db:import-legacy
npm run worker
```

The importer converts old knowledge rows to manual draft sources and queues active rows for re-chunking/re-embedding. Existing unanswered questions remain. The old semantic cache is intentionally not migrated. Environment `BOT_*` values seed the first dashboard draft. Review and publish before removing any legacy table; keep `/api/chat` until clients have moved to v1.

## Validation commands

```bash
npm run lint
npm test
npm run build
```

Database changes are generated in `drizzle/`. Do not mix embeddings with different dimensions in one profile/generation. For a model with dimensions other than 1536, add a matching expression index/migration before publication.
