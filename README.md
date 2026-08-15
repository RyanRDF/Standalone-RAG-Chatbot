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

## API-first integration

The RAG service does not require consumers to use its widget. A website or application may build any user interface it wants and treat this deployment as a versioned HTTP API. The caller can be plain browser JavaScript, React, Vue, WordPress, PHP, Go, Python, a mobile application, or another backend.

```text
Consumer-owned UI/widget -> HTTPS POST /api/v1/chat -> RAG service -> versioned JSON/SSE response
```

The included React widget is a reference client used by the local landing page. It is optional, not part of the API contract, and may be copied or replaced without changing the RAG backend.

One deployment still represents one bot: every authorized client uses the same published identity, configuration, and knowledge generation. Multiple websites can use that bot. Giving every customer a different bot or knowledge base requires one deployment per customer or an additional multi-tenant layer.

### Client types

Create clients from **Dashboard -> API clients**:

- **Browser client:** for JavaScript running in a visitor's browser. It uses a public `client_...` ID in `X-Chat-Client`. Every allowed origin must match exactly, including scheme, host, and non-default port. The server validates the browser `Origin` header and returns CORS headers only for that origin.
- **Server client:** for PHP, Go, Python, mobile backends, and other trusted servers. It uses `Authorization: Bearer chat_sk_...`. The key is displayed once, stored only as a hash, and must never be embedded in browser JavaScript, a mobile bundle, or a public repository.

Create a separate client per website or integration so it can have its own rate limit and be revoked without affecting others.

### Endpoints

- `GET /api/v1/config`
- `POST /api/v1/chat`
- `DELETE /api/v1/conversations/{id}`
- `POST /api/v1/feedback`
- signed image/preview/download routes under `/api/v1/assets/{id}`
- `GET /api/health`

### Chat request and response

The first request does not include `conversation`:

```http
POST /api/v1/chat HTTP/1.1
Host: bot.example.com
Content-Type: application/json
X-Chat-Client: client_public_id

{
  "message": "What does the thesis discuss?",
  "locale": "en",
  "stream": false
}
```

`locale` is optional. When omitted, the server detects Indonesian or English from the message and otherwise uses the bot's default locale.

Example JSON response:

```json
{
  "version": "1",
  "messageId": "0cceaf51-7429-4b71-a65a-e822dd37859e",
  "conversation": {
    "id": "267d10f0-5fce-4cf2-b61e-c3417c4261df",
    "token": "opaque-conversation-token",
    "expiresAt": "2026-08-22T12:00:00.000Z"
  },
  "answer": {
    "markdown": "The published document states ... [S1]"
  },
  "citations": [
    {
      "id": "S1",
      "title": "Published source",
      "page": 5,
      "previewUrl": "/api/v1/assets/..."
    }
  ],
  "media": [],
  "finishReason": "stop"
}
```

Possible `finishReason` values are `stop`, `no_evidence`, `blocked`, `error`, and `cache`. Render `answer.markdown` as untrusted Markdown: do not enable raw HTML or executable links. Citation and media URLs are selected and signed by the server.

`previewUrl` and `media[].url` may be relative paths such as `/api/v1/assets/...`. A cross-origin consumer must resolve them against the chatbot API origin, for example `new URL(assetUrl, endpoint).href`, rather than against the consumer website. Signed asset URLs expire after a short period (15 minutes by default), so do not store them as permanent document URLs.

For every follow-up, send both the original conversation ID and opaque token:

```json
{
  "message": "Who supervised it?",
  "conversation": {
    "id": "267d10f0-5fce-4cf2-b61e-c3417c4261df",
    "token": "opaque-conversation-token"
  },
  "stream": false
}
```

The token is normally returned when the conversation is created. Later responses may repeat the conversation metadata without repeating the token. Clients must preserve the original token instead of replacing it with `undefined`. Never submit a client-authored assistant history; the server owns, validates, limits, and expires conversation history. Anonymous retention defaults to seven days and is configurable from zero to thirty days.

### Custom browser widget example

This example deliberately uses no React or project-specific widget code:

```html
<form id="chat-form">
  <input id="chat-message" autocomplete="off" />
  <button>Send</button>
</form>
<div id="chat-output"></div>

<script>
  const endpoint = "https://bot.example.com/api/v1/chat";
  const clientId = "client_public_id";
  let conversation;

  document.querySelector("#chat-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.querySelector("#chat-message");
    const message = input.value.trim();
    if (!message) return;

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Chat-Client": clientId
      },
      body: JSON.stringify({ message, conversation, stream: false })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Chat request failed");

    if (data.conversation) {
      conversation = {
        ...data.conversation,
        token: data.conversation.token ?? conversation?.token
      };
    }
    document.querySelector("#chat-output").textContent = data.answer.markdown;
    input.value = "";
  });
</script>
```

Use an exact production origin such as `https://www.example.com` in the browser client's allowlist. `https://example.com`, `https://www.example.com`, and `http://localhost:3000` are different origins.

### Server-to-server examples

PHP with cURL:

```php
<?php
$payload = json_encode(["message" => "What services are available?", "stream" => false]);
$request = curl_init("https://bot.example.com/api/v1/chat");
curl_setopt_array($request, [
    CURLOPT_POST => true,
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_HTTPHEADER => [
        "Authorization: Bearer " . getenv("CHATBOT_API_KEY"),
        "Content-Type: application/json",
    ],
    CURLOPT_POSTFIELDS => $payload,
]);
$response = curl_exec($request);
curl_close($request);
echo $response;
```

Python:

```python
import os
import requests

response = requests.post(
    "https://bot.example.com/api/v1/chat",
    headers={"Authorization": f"Bearer {os.environ['CHATBOT_API_KEY']}"},
    json={"message": "What services are available?", "stream": False},
    timeout=30,
)
response.raise_for_status()
print(response.json()["answer"]["markdown"])
```

Go:

```go
payload := strings.NewReader(`{"message":"What services are available?","stream":false}`)
request, _ := http.NewRequest(http.MethodPost, "https://bot.example.com/api/v1/chat", payload)
request.Header.Set("Authorization", "Bearer "+os.Getenv("CHATBOT_API_KEY"))
request.Header.Set("Content-Type", "application/json")
response, err := http.DefaultClient.Do(request)
if err != nil {
    log.Fatal(err)
}
defer response.Body.Close()
```

Production integrations should set HTTP timeouts, check non-2xx responses, limit input length, and preserve the conversation ID/token pair when they need follow-ups.

### Streaming

Set `stream: true` or send `Accept: text/event-stream` for Server-Sent Events. The event contract is:

- `start`
- `status`
- `text_delta`
- `citation`
- `media`
- `finish`
- `error`

The terminal `finish` event contains the complete versioned response, including conversation metadata. Consumers should treat it as authoritative.

### Optional reference React widget

The repository's own landing page uses:

```tsx
<ChatWidget
  endpoint="https://bot.example.com/api/v1/chat"
  clientId="client_public_id"
/>
```

This component demonstrates token preservation, citations, signed media, reset, and browser-client authentication. It is not required by the server and is not currently published as a standalone npm package or universal script.

The compatibility `POST /api/chat` route remains for one migration release but is ephemeral and ignores client-provided history. New integrations should use `/api/v1/chat` only.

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
