import { z } from 'zod';
import pool from '@/core/db';
import { CONFIG } from '@/core/config';

export const BotConfigurationSchema = z.object({
  identity: z.object({
    name: z.string().trim().min(1).max(120),
    organization: z.string().trim().min(1).max(160),
    description: z.string().trim().max(2000),
    purpose: z.string().trim().max(2000),
    audience: z.string().trim().max(1000),
    contact: z.string().trim().max(500),
    timezone: z.string().trim().min(1).max(100),
    defaultLocale: z.enum(['id', 'en']),
  }),
  behavior: z.object({
    tone: z.string().trim().min(1).max(200),
    responseLength: z.enum(['short', 'balanced', 'detailed']),
    greeting: z.string().trim().max(1000),
    noAnswerMessage: z.string().trim().min(1).max(1000),
    outOfScopeMessage: z.string().trim().min(1).max(1000),
    advancedInstructions: z.string().trim().max(8000),
    supportedLocales: z.array(z.enum(['id', 'en'])).min(1),
  }),
  appearance: z.object({
    logoUrl: z.string().trim().url().or(z.literal('')).default(''),
    accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    welcomeMessage: z.string().trim().max(1000),
    placeholder: z.string().trim().max(200),
    suggestions: z.array(z.string().trim().min(1).max(200)).max(8),
    showCitations: z.boolean(),
    showMedia: z.boolean(),
  }),
  retrieval: z.object({
    semanticWeight: z.number().min(0).max(1),
    keywordWeight: z.number().min(0).max(1),
    rrfK: z.number().int().min(1).max(200),
    candidateLimit: z.number().int().min(5).max(100),
    maxEvidence: z.number().int().min(1).max(20),
    maxChunksPerSource: z.number().int().min(1).max(10),
    minSemanticSimilarity: z.number().min(-1).max(1),
    evidenceTokenBudget: z.number().int().min(500).max(20000),
  }),
  conversation: z.object({
    retentionDays: z.number().int().min(0).max(30),
    maxHistoryPairs: z.number().int().min(0).max(20),
  }),
  features: z.object({
    exactCacheEnabled: z.boolean(),
    exactCacheTtlHours: z.number().int().min(1).max(168),
    describeUncaptionedImages: z.boolean(),
  }),
}).superRefine((configuration, context) => {
  if (!configuration.behavior.supportedLocales.includes(configuration.identity.defaultLocale)) {
    context.addIssue({ code: 'custom', path: ['behavior', 'supportedLocales'], message: 'Supported locales must include the default locale.' });
  }
  if (configuration.retrieval.semanticWeight + configuration.retrieval.keywordWeight <= 0) {
    context.addIssue({ code: 'custom', path: ['retrieval'], message: 'At least one retrieval weight must be greater than zero.' });
  }
});

export type BotConfiguration = z.infer<typeof BotConfigurationSchema>;

export interface BotConfigurationRecord {
  id: string | null;
  version: number;
  status: 'draft' | 'published' | 'fallback';
  configuration: BotConfiguration;
  createdAt: string | null;
  publishedAt: string | null;
}

export function environmentConfiguration(): BotConfiguration {
  return {
    identity: {
      name: CONFIG.bot.name,
      organization: CONFIG.bot.organization,
      description: CONFIG.bot.description,
      purpose: `Answer questions about ${CONFIG.bot.organization} using published source material.`,
      audience: 'Visitors who need accurate information from the published knowledge base.',
      contact: CONFIG.bot.contact,
      timezone: CONFIG.bot.timezone,
      defaultLocale: CONFIG.bot.defaultLanguage,
    },
    behavior: {
      tone: 'Warm, concise, professional, and direct',
      responseLength: 'balanced',
      greeting: CONFIG.widget.welcomeMessage,
      noAnswerMessage: `I do not have enough published information to answer that. Please ${CONFIG.bot.contact}.`,
      outOfScopeMessage: `I can only help with information about ${CONFIG.bot.organization}.`,
      advancedInstructions: CONFIG.bot.extraRules,
      supportedLocales: ['id', 'en'],
    },
    appearance: {
      logoUrl: '',
      accentColor: CONFIG.widget.accentColor,
      welcomeMessage: CONFIG.widget.welcomeMessage,
      placeholder: CONFIG.widget.placeholder,
      suggestions: [...CONFIG.widget.suggestions],
      showCitations: true,
      showMedia: true,
    },
    retrieval: {
      semanticWeight: 0.7,
      keywordWeight: 0.3,
      rrfK: 60,
      candidateLimit: 30,
      maxEvidence: 8,
      maxChunksPerSource: 3,
      minSemanticSimilarity: 0.35,
      evidenceTokenBudget: 6000,
    },
    conversation: {
      retentionDays: 7,
      maxHistoryPairs: 3,
    },
    features: {
      exactCacheEnabled: true,
      exactCacheTtlHours: 24,
      describeUncaptionedImages: true,
    },
  };
}

function parseConfiguration(value: unknown): BotConfiguration {
  const parsed = BotConfigurationSchema.safeParse(value);
  if (parsed.success) return parsed.data;

  console.error('[config] invalid stored configuration, using environment defaults', parsed.error.flatten());
  return environmentConfiguration();
}

interface ConfigurationRow {
  id: string;
  version: number;
  status: 'draft' | 'published';
  configuration: unknown;
  created_at: Date;
  published_at: Date | null;
}

function toRecord(row: ConfigurationRow): BotConfigurationRecord {
  return {
    id: row.id,
    version: row.version,
    status: row.status,
    configuration: parseConfiguration(row.configuration),
    createdAt: row.created_at.toISOString(),
    publishedAt: row.published_at?.toISOString() ?? null,
  };
}

export async function getPublishedConfiguration(): Promise<BotConfigurationRecord> {
  try {
    const { rows } = await pool.query<ConfigurationRow>(
      `SELECT id, version, status, configuration, created_at, published_at
         FROM bot_config_versions
        WHERE status = 'published'
        ORDER BY version DESC
        LIMIT 1`
    );
    if (rows[0]) return toRecord(rows[0]);
  } catch (error) {
    if (!isMissingTable(error)) throw error;
  }

  return {
    id: null,
    version: 0,
    status: 'fallback',
    configuration: environmentConfiguration(),
    createdAt: null,
    publishedAt: null,
  };
}

export async function getOrCreateDraftConfiguration(userId?: string): Promise<BotConfigurationRecord> {
  const existing = await pool.query<ConfigurationRow>(
    `SELECT id, version, status, configuration, created_at, published_at
       FROM bot_config_versions
      WHERE status = 'draft'
      ORDER BY version DESC
      LIMIT 1`
  );
  if (existing.rows[0]) return toRecord(existing.rows[0]);

  const published = await getPublishedConfiguration();
  const { rows } = await pool.query<ConfigurationRow>(
    `INSERT INTO bot_config_versions (version, status, configuration, created_by)
     VALUES ((SELECT COALESCE(MAX(version), 0) + 1 FROM bot_config_versions), 'draft', $1::jsonb, $2)
     RETURNING id, version, status, configuration, created_at, published_at`,
    [JSON.stringify(published.configuration), userId ?? null]
  );
  return toRecord(rows[0]);
}

export async function saveDraftConfiguration(
  value: unknown,
  userId?: string
): Promise<BotConfigurationRecord> {
  const configuration = BotConfigurationSchema.parse(value);
  const draft = await getOrCreateDraftConfiguration(userId);
  const { rows } = await pool.query<ConfigurationRow>(
    `UPDATE bot_config_versions
        SET configuration = $2::jsonb, created_by = COALESCE($3, created_by)
      WHERE id = $1 AND status = 'draft'
      RETURNING id, version, status, configuration, created_at, published_at`,
    [draft.id, JSON.stringify(configuration), userId ?? null]
  );
  return toRecord(rows[0]);
}

export async function publishDraftConfiguration(userId?: string): Promise<BotConfigurationRecord> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const draft = await client.query<ConfigurationRow>(
      `SELECT id, version, status, configuration, created_at, published_at
         FROM bot_config_versions
        WHERE status = 'draft'
        ORDER BY version DESC
        LIMIT 1
        FOR UPDATE`
    );
    if (!draft.rows[0]) throw new Error('No draft configuration exists');

    await client.query(`UPDATE bot_config_versions SET status = 'archived' WHERE status = 'published'`);
    const published = await client.query<ConfigurationRow>(
      `UPDATE bot_config_versions
          SET status = 'published', published_at = NOW(), created_by = COALESCE($2, created_by)
        WHERE id = $1
        RETURNING id, version, status, configuration, created_at, published_at`,
      [draft.rows[0].id, userId ?? null]
    );
    if (userId) {
      await client.query(
        `INSERT INTO audit_events (user_id, action, target_type, target_id, metadata)
         VALUES ($1, 'configuration.published', 'bot_config_version', $2, $3::jsonb)`,
        [userId, draft.rows[0].id, JSON.stringify({ version: draft.rows[0].version })]
      );
    }
    await client.query(`DELETE FROM response_cache_v2`);
    await client.query('COMMIT');
    return toRecord(published.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function listConfigurationVersions(): Promise<BotConfigurationRecord[]> {
  const { rows } = await pool.query<ConfigurationRow>(
    `SELECT id, version, status, configuration, created_at, published_at
       FROM bot_config_versions
      ORDER BY version DESC
      LIMIT 25`
  );
  return rows.map(toRecord);
}

export async function rollbackConfiguration(version: number, userId?: string): Promise<BotConfigurationRecord> {
  const { rows } = await pool.query<{ configuration: unknown }>(
    `SELECT configuration FROM bot_config_versions WHERE version = $1 LIMIT 1`,
    [version]
  );
  if (!rows[0]) throw new Error('Configuration version not found');
  return saveDraftConfiguration(rows[0].configuration, userId);
}

export function publicConfiguration(record: BotConfigurationRecord) {
  const config = record.configuration;
  return {
    version: record.version,
    bot: {
      name: config.identity.name,
      organization: config.identity.organization,
      description: config.identity.description,
      accentColor: config.appearance.accentColor,
      logoUrl: config.appearance.logoUrl,
      welcomeMessage: config.appearance.welcomeMessage,
      placeholder: config.appearance.placeholder,
      suggestions: config.appearance.suggestions,
      showCitations: config.appearance.showCitations,
      showMedia: config.appearance.showMedia,
      defaultLocale: config.identity.defaultLocale,
    },
  };
}

function isMissingTable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '42P01';
}
