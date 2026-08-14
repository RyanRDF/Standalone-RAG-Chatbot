import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { EmbeddingModel, LanguageModel } from 'ai';
import pool from '@/core/db';
import { decryptSecret } from '@/server/secrets';

export type ModelCapability = 'answer' | 'embedding' | 'vision';

export interface ResolvedLanguageModel {
  model: LanguageModel;
  profileKey: string;
  modelId: string;
  providerName: string;
  providerKind: 'openai' | 'openai_compatible';
  maxOutputTokens: number;
}

export interface ResolvedEmbeddingModel {
  model: EmbeddingModel;
  profileKey: string;
  modelId: string;
  providerName: string;
  dimensions: number;
}

export interface ResolvedModerationProvider {
  endpoint: string;
  apiKey: string;
  headers?: Record<string, string>;
}

interface ProfileRow {
  id: string;
  capability: ModelCapability;
  model_id: string;
  embedding_dimensions: number | null;
  max_output_tokens: number | null;
  provider_id: string;
  provider_name: string;
  provider_kind: 'openai' | 'openai_compatible';
  base_url: string | null;
  encrypted_secret: string;
  encrypted_headers: string | null;
}

function environmentProviderAvailable(): boolean {
  return process.env.NODE_ENV !== 'production' && !!process.env.OPENAI_API_KEY?.trim();
}

export function getEnvironmentProviderStatus() {
  return {
    available: environmentProviderAvailable(),
    name: 'Development OpenAI',
    answerModel: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    embeddingModel: process.env.OPENAI_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small',
    visionModel: process.env.OPENAI_VISION_MODEL?.trim() || process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
  };
}

async function activeProfile(capability: ModelCapability): Promise<ProfileRow | null> {
  const { rows } = await pool.query<ProfileRow>(
    `SELECT mp.id, mp.capability, mp.model_id, mp.embedding_dimensions, mp.max_output_tokens,
            pc.id AS provider_id, pc.name AS provider_name, pc.kind AS provider_kind,
            pc.base_url, pc.encrypted_secret, pc.encrypted_headers
       FROM model_profiles mp
       JOIN provider_connections pc ON pc.id = mp.provider_connection_id
      WHERE mp.capability = $1 AND mp.is_active = TRUE AND pc.is_active = TRUE
      ORDER BY mp.updated_at DESC
      LIMIT 1`,
    [capability]
  );
  return rows[0] ?? null;
}

function parseHeaders(value: string | null): Record<string, string> | undefined {
  if (!value) return undefined;
  const parsed = JSON.parse(decryptSecret(value));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  return Object.fromEntries(
    Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  );
}

export async function resolveLanguageModel(
  capability: 'answer' | 'vision' = 'answer'
): Promise<ResolvedLanguageModel> {
  if (environmentProviderAvailable()) {
    const modelId =
      capability === 'vision'
        ? process.env.OPENAI_VISION_MODEL?.trim() || process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini'
        : process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
    const provider = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
    return {
      model: provider.responses(modelId),
      profileKey: `env:openai:${capability}:${modelId}`,
      modelId,
      providerName: 'Development OpenAI',
      providerKind: 'openai',
      maxOutputTokens: Number(process.env.MAX_OUTPUT_TOKENS) || 500,
    };
  }

  const profile = await activeProfile(capability);
  if (!profile) throw new Error(`No active ${capability} model profile is configured`);
  const apiKey = decryptSecret(profile.encrypted_secret);
  const headers = parseHeaders(profile.encrypted_headers);

  if (profile.provider_kind === 'openai') {
    const provider = createOpenAI({ apiKey, baseURL: profile.base_url ?? undefined, headers });
    return {
      model: provider.responses(profile.model_id),
      profileKey: profile.id,
      modelId: profile.model_id,
      providerName: profile.provider_name,
      providerKind: 'openai',
      maxOutputTokens: profile.max_output_tokens ?? 500,
    };
  }

  if (!profile.base_url) throw new Error('OpenAI-compatible providers require a base URL');
  const provider = createOpenAICompatible({
    name: profile.provider_name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'compatible',
    baseURL: profile.base_url,
    apiKey,
    headers,
    supportsStructuredOutputs: true,
  });
  return {
    model: provider.chatModel(profile.model_id),
    profileKey: profile.id,
    modelId: profile.model_id,
    providerName: profile.provider_name,
    providerKind: 'openai_compatible',
    maxOutputTokens: profile.max_output_tokens ?? 500,
  };
}

export async function resolveEmbeddingModel(): Promise<ResolvedEmbeddingModel> {
  if (environmentProviderAvailable()) {
    const modelId = process.env.OPENAI_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small';
    const provider = createOpenAI({ apiKey: process.env.OPENAI_API_KEY });
    return {
      model: provider.embedding(modelId),
      profileKey: `env:openai:embedding:${modelId}:1536`,
      modelId,
      providerName: 'Development OpenAI',
      dimensions: Number(process.env.OPENAI_EMBEDDING_DIMENSIONS) || 1536,
    };
  }

  const profile = await activeProfile('embedding');
  if (!profile) throw new Error('No active embedding model profile is configured');
  const apiKey = decryptSecret(profile.encrypted_secret);
  const headers = parseHeaders(profile.encrypted_headers);

  if (profile.provider_kind === 'openai') {
    const provider = createOpenAI({ apiKey, baseURL: profile.base_url ?? undefined, headers });
    return {
      model: provider.embedding(profile.model_id),
      profileKey: profile.id,
      modelId: profile.model_id,
      providerName: profile.provider_name,
      dimensions: profile.embedding_dimensions ?? 1536,
    };
  }

  if (!profile.base_url) throw new Error('OpenAI-compatible providers require a base URL');
  const provider = createOpenAICompatible({
    name: profile.provider_name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'compatible',
    baseURL: profile.base_url,
    apiKey,
    headers,
  });
  return {
    model: provider.embeddingModel(profile.model_id),
    profileKey: profile.id,
    modelId: profile.model_id,
    providerName: profile.provider_name,
    dimensions: profile.embedding_dimensions ?? 1536,
  };
}

/** Moderation is used when the selected provider is OpenAI. Compatible providers may not implement this endpoint. */
export async function resolveModerationProvider(): Promise<ResolvedModerationProvider | null> {
  if (environmentProviderAvailable()) {
    return {
      endpoint: 'https://api.openai.com/v1/moderations',
      apiKey: process.env.OPENAI_API_KEY!.trim(),
    };
  }
  const profile = await activeProfile('answer');
  if (!profile || profile.provider_kind !== 'openai') return null;
  return {
    endpoint: `${(profile.base_url || 'https://api.openai.com/v1').replace(/\/$/, '')}/moderations`,
    apiKey: decryptSecret(profile.encrypted_secret),
    headers: parseHeaders(profile.encrypted_headers),
  };
}
