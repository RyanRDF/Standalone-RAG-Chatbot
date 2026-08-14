import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const vector = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector';
  },
  toDriver(value) {
    return `[${value.join(',')}]`;
  },
  fromDriver(value) {
    return value
      .slice(1, -1)
      .split(',')
      .filter(Boolean)
      .map(Number);
  },
});

export const roleEnum = pgEnum('team_role', ['owner', 'admin', 'editor', 'viewer']);
export const configStatusEnum = pgEnum('config_status', ['draft', 'published', 'archived']);
export const sourceKindEnum = pgEnum('source_kind', ['manual', 'file']);
export const sourceVisibilityEnum = pgEnum('source_visibility', [
  'answer_only',
  'preview',
  'download',
]);
export const sourceStatusEnum = pgEnum('source_status', [
  'draft',
  'processing',
  'ready',
  'published',
  'failed',
  'archived',
]);
export const jobStatusEnum = pgEnum('job_status', [
  'queued',
  'processing',
  'review',
  'completed',
  'failed',
  'dead',
]);
export const generationStatusEnum = pgEnum('generation_status', [
  'building',
  'published',
  'archived',
]);
export const providerKindEnum = pgEnum('provider_kind', ['openai', 'openai_compatible']);
export const modelCapabilityEnum = pgEnum('model_capability', ['answer', 'embedding', 'vision']);
export const clientKindEnum = pgEnum('api_client_kind', ['browser', 'server']);
export const messageRoleEnum = pgEnum('message_role', ['user', 'assistant']);
export const assetKindEnum = pgEnum('asset_kind', ['image', 'document', 'link']);

// Better Auth core schema. Property names intentionally match Better Auth's model fields.
export const user = pgTable(
  'user',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    emailVerified: boolean('email_verified').notNull().default(false),
    image: text('image'),
    role: roleEnum('role').notNull().default('viewer'),
    mustChangePassword: boolean('must_change_password').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('user_email_unique').on(table.email)]
);

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [uniqueIndex('session_token_unique').on(table.token), index('session_user_idx').on(table.userId)]
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('account_user_idx').on(table.userId)]
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('verification_identifier_idx').on(table.identifier)]
);

export const botConfigVersions = pgTable(
  'bot_config_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    version: integer('version').notNull(),
    status: configStatusEnum('status').notNull().default('draft'),
    configuration: jsonb('configuration').$type<Record<string, unknown>>().notNull(),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    publishedAt: timestamp('published_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('bot_config_version_unique').on(table.version), index('bot_config_status_idx').on(table.status)]
);

export const providerConnections = pgTable('provider_connections', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 120 }).notNull(),
  kind: providerKindEnum('kind').notNull(),
  baseUrl: text('base_url'),
  encryptedSecret: text('encrypted_secret').notNull(),
  encryptedHeaders: text('encrypted_headers'),
  isActive: boolean('is_active').notNull().default(true),
  lastTestedAt: timestamp('last_tested_at', { withTimezone: true }),
  lastTestSucceeded: boolean('last_test_succeeded'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const modelProfiles = pgTable(
  'model_profiles',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    providerConnectionId: uuid('provider_connection_id')
      .notNull()
      .references(() => providerConnections.id, { onDelete: 'cascade' }),
    capability: modelCapabilityEnum('capability').notNull(),
    modelId: varchar('model_id', { length: 160 }).notNull(),
    embeddingDimensions: integer('embedding_dimensions'),
    maxOutputTokens: integer('max_output_tokens'),
    isActive: boolean('is_active').notNull().default(true),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('model_profile_capability_idx').on(table.capability, table.isActive),
    uniqueIndex('model_profile_unique').on(table.providerConnectionId, table.capability, table.modelId),
  ]
);

export const knowledgeGenerations = pgTable('knowledge_generations', {
  id: uuid('id').primaryKey().defaultRandom(),
  status: generationStatusEnum('status').notNull().default('building'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp('published_at', { withTimezone: true }),
});

export const knowledgeSources = pgTable(
  'knowledge_sources',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: sourceKindEnum('kind').notNull(),
    title: varchar('title', { length: 255 }).notNull(),
    category: varchar('category', { length: 100 }),
    visibility: sourceVisibilityEnum('visibility').notNull().default('preview'),
    status: sourceStatusEnum('status').notNull().default('draft'),
    currentVersion: integer('current_version').notNull().default(1),
    publishedVersionId: uuid('published_version_id'),
    createdBy: text('created_by').references(() => user.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('knowledge_source_status_idx').on(table.status), index('knowledge_source_category_idx').on(table.category)]
);

export const sourceVersions = pgTable(
  'source_versions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    status: sourceStatusEnum('status').notNull().default('draft'),
    originalFileName: text('original_file_name'),
    storedPath: text('stored_path'),
    mimeType: varchar('mime_type', { length: 160 }),
    sizeBytes: integer('size_bytes'),
    sha256: varchar('sha256', { length: 64 }),
    manualContent: text('manual_content'),
    parserMetadata: jsonb('parser_metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex('source_version_unique').on(table.sourceId, table.version), index('source_version_hash_idx').on(table.sha256)]
);

export const ingestionJobs = pgTable(
  'ingestion_jobs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceVersionId: uuid('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    status: jobStatusEnum('status').notNull().default('queued'),
    attempts: integer('attempts').notNull().default(0),
    progress: integer('progress').notNull().default(0),
    error: text('error'),
    lockedBy: text('locked_by'),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => [index('ingestion_job_claim_idx').on(table.status, table.createdAt)]
);

export const chunks = pgTable(
  'knowledge_chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: 'cascade' }),
    sourceVersionId: uuid('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    generationId: uuid('generation_id').references(() => knowledgeGenerations.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(),
    heading: text('heading'),
    content: text('content').notNull(),
    pageStart: integer('page_start'),
    pageEnd: integer('page_end'),
    tokenCount: integer('token_count').notNull().default(0),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('knowledge_chunk_ordinal_unique').on(table.sourceVersionId, table.ordinal),
    index('knowledge_chunk_source_idx').on(table.sourceId, table.sourceVersionId),
    index('knowledge_chunk_generation_idx').on(table.generationId),
  ]
);

export const chunkEmbeddings = pgTable(
  'chunk_embeddings',
  {
    chunkId: uuid('chunk_id')
      .notNull()
      .references(() => chunks.id, { onDelete: 'cascade' }),
    profileKey: varchar('profile_key', { length: 200 }).notNull(),
    dimensions: integer('dimensions').notNull(),
    embedding: vector('embedding').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.chunkId, table.profileKey] }), index('chunk_embedding_profile_idx').on(table.profileKey)]
);

export const assets = pgTable(
  'knowledge_assets',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sourceId: uuid('source_id')
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: 'cascade' }),
    sourceVersionId: uuid('source_version_id')
      .notNull()
      .references(() => sourceVersions.id, { onDelete: 'cascade' }),
    kind: assetKindEnum('kind').notNull(),
    storagePath: text('storage_path'),
    externalUrl: text('external_url'),
    mimeType: varchar('mime_type', { length: 160 }),
    fileName: text('file_name'),
    title: text('title'),
    caption: text('caption'),
    altText: text('alt_text'),
    page: integer('page'),
    width: integer('width'),
    height: integer('height'),
    sha256: varchar('sha256', { length: 64 }),
    approved: boolean('approved').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('knowledge_asset_source_idx').on(table.sourceId, table.sourceVersionId)]
);

export const chunkAssets = pgTable(
  'chunk_assets',
  {
    chunkId: uuid('chunk_id')
      .notNull()
      .references(() => chunks.id, { onDelete: 'cascade' }),
    assetId: uuid('asset_id')
      .notNull()
      .references(() => assets.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.chunkId, table.assetId] })]
);

export const apiClients = pgTable(
  'api_clients',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: varchar('name', { length: 120 }).notNull(),
    kind: clientKindEnum('kind').notNull(),
    publicId: varchar('public_id', { length: 80 }).notNull(),
    keyHash: varchar('key_hash', { length: 64 }),
    allowedOrigins: jsonb('allowed_origins').$type<string[]>().notNull().default([]),
    scopes: jsonb('scopes').$type<string[]>().notNull().default(['chat']),
    requestsPerMinute: integer('requests_per_minute').notNull().default(60),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
  },
  (table) => [uniqueIndex('api_client_public_id_unique').on(table.publicId)]
);

export const rateCounters = pgTable(
  'rate_counters',
  {
    key: varchar('key', { length: 200 }).notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    count: integer('count').notNull().default(1),
  },
  (table) => [primaryKey({ columns: [table.key, table.windowStart] })]
);

export const conversations = pgTable(
  'conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tokenHash: varchar('token_hash', { length: 64 }).notNull(),
    apiClientId: uuid('api_client_id').references(() => apiClients.id, { onDelete: 'set null' }),
    locale: varchar('locale', { length: 12 }).notNull().default('en'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('conversation_expiry_idx').on(table.expiresAt)]
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => conversations.id, { onDelete: 'cascade' }),
    role: messageRoleEnum('role').notNull(),
    content: text('content').notNull(),
    responsePayload: jsonb('response_payload').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('message_conversation_idx').on(table.conversationId, table.createdAt)]
);

export const responseCache = pgTable(
  'response_cache_v2',
  {
    cacheKey: varchar('cache_key', { length: 64 }).primaryKey(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    hitCount: integer('hit_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('response_cache_v2_expiry_idx').on(table.expiresAt)]
);

export const feedback = pgTable('feedback', {
  id: uuid('id').primaryKey().defaultRandom(),
  messageId: uuid('message_id').references(() => messages.id, { onDelete: 'set null' }),
  rating: integer('rating'),
  comment: text('comment'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const usageEvents = pgTable(
  'usage_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    requestId: varchar('request_id', { length: 80 }),
    stage: varchar('stage', { length: 60 }).notNull(),
    provider: varchar('provider', { length: 80 }),
    model: varchar('model', { length: 160 }),
    inputTokens: integer('input_tokens').notNull().default(0),
    outputTokens: integer('output_tokens').notNull().default(0),
    cachedTokens: integer('cached_tokens').notNull().default(0),
    latencyMs: integer('latency_ms'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('usage_event_created_idx').on(table.createdAt)]
);

export const auditEvents = pgTable(
  'audit_events',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    action: varchar('action', { length: 120 }).notNull(),
    targetType: varchar('target_type', { length: 80 }),
    targetId: text('target_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text('ip_address'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('audit_event_created_idx').on(table.createdAt)]
);

export const evaluationSets = pgTable('evaluation_sets', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 160 }).notNull(),
  cases: jsonb('cases').$type<Array<Record<string, unknown>>>().notNull().default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const evaluationRuns = pgTable('evaluation_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  evaluationSetId: uuid('evaluation_set_id')
    .notNull()
    .references(() => evaluationSets.id, { onDelete: 'cascade' }),
  results: jsonb('results').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});
