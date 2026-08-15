import pool from '@/core/db';
import type { BotConfiguration } from '@/core/configuration';
import { embedText } from '@/core/ai-runtime';

export interface EvidenceAsset {
  id: string;
  kind: 'image' | 'document' | 'link';
  storagePath: string | null;
  externalUrl: string | null;
  mimeType: string | null;
  fileName: string | null;
  title: string | null;
  caption: string | null;
  altText: string | null;
  page: number | null;
}

export interface EvidenceBlock {
  evidenceId: string;
  chunkId: string;
  sourceId: string;
  sourceVersionId: string;
  sourceTitle: string;
  visibility: 'answer_only' | 'preview' | 'download';
  ordinal: number;
  heading: string | null;
  content: string;
  pageStart: number | null;
  pageEnd: number | null;
  semanticSimilarity: number | null;
  lexicalRank: number | null;
  score: number;
  assets: EvidenceAsset[];
}

export interface HybridRetrievalResult {
  evidence: EvidenceBlock[];
  profileKey: string;
  embeddingModelId: string;
  topSemanticSimilarity: number;
  generationId: string;
}

interface CandidateRow {
  id: string;
  source_id: string;
  source_version_id: string;
  source_title: string;
  visibility: EvidenceBlock['visibility'];
  ordinal: number;
  heading: string | null;
  content: string;
  page_start: number | null;
  page_end: number | null;
  semantic_similarity: number | null;
  lexical_rank: number | null;
  score: number;
}

export async function retrieveHybrid(
  question: string,
  config: BotConfiguration,
  requestId?: string
): Promise<HybridRetrievalResult> {
  const embedded = await embedText(expandRetrievalQuestion(question), requestId);
  const vectorLiteral = `[${embedded.embedding.join(',')}]`;
  const dimension = Math.trunc(embedded.dimensions);
  if (dimension < 1 || dimension > 100_000) throw new Error('Invalid embedding dimensions');
  const distanceExpression =
    dimension === 1536
      ? `(ce.embedding::vector(1536) <=> $1::vector(1536))`
      : `(ce.embedding <=> $1::vector)`;

  const { semanticWeight, keywordWeight, rrfK, candidateLimit } = config.retrieval;
  const lexicalQuery = buildLexicalQuery(question);
  const { rows } = await pool.query<CandidateRow>(
    `WITH semantic AS (
       SELECT ranked.id, ranked.semantic_similarity,
              ROW_NUMBER() OVER (ORDER BY ranked.semantic_distance) AS semantic_rank
         FROM (
           SELECT c.id, ${distanceExpression} AS semantic_distance,
                  1 - ${distanceExpression} AS semantic_similarity
             FROM chunk_embeddings ce
             JOIN knowledge_chunks c ON c.id = ce.chunk_id
             JOIN knowledge_sources ks ON ks.id = c.source_id
            WHERE ce.profile_key = $2
              AND ce.dimensions = $3
              AND ks.status = 'published'
              AND ks.published_version_id = c.source_version_id
            ORDER BY ${distanceExpression}
            LIMIT $4
         ) ranked
     ),
     lexical AS (
       SELECT ranked.id, ranked.lexical_score,
              ROW_NUMBER() OVER (ORDER BY ranked.lexical_score DESC) AS lexical_rank
         FROM (
           SELECT c.id,
                  ts_rank_cd(
                    to_tsvector('simple', COALESCE(c.heading, '') || ' ' || c.content),
                    websearch_to_tsquery('simple', $5)
                  ) AS lexical_score
             FROM knowledge_chunks c
             JOIN knowledge_sources ks ON ks.id = c.source_id
            WHERE ks.status = 'published'
              AND ks.published_version_id = c.source_version_id
              AND to_tsvector('simple', COALESCE(c.heading, '') || ' ' || c.content)
                  @@ websearch_to_tsquery('simple', $5)
            ORDER BY lexical_score DESC
            LIMIT $4
         ) ranked
     ),
     combined AS (
       SELECT COALESCE(s.id, l.id) AS id,
              s.semantic_similarity,
              s.semantic_rank,
              l.lexical_rank,
              (CASE WHEN s.semantic_rank IS NULL THEN 0::double precision
                    ELSE $6::double precision / ($8::double precision + s.semantic_rank::double precision) END) +
              (CASE WHEN l.lexical_rank IS NULL THEN 0::double precision
                    ELSE $7::double precision / ($8::double precision + l.lexical_rank::double precision) END) AS score
         FROM semantic s
         FULL OUTER JOIN lexical l ON l.id = s.id
     )
     SELECT c.id, c.source_id, c.source_version_id, ks.title AS source_title,
            ks.visibility, c.ordinal, c.heading, c.content, c.page_start, c.page_end,
            combined.semantic_similarity, combined.lexical_rank, combined.score
       FROM combined
       JOIN knowledge_chunks c ON c.id = combined.id
       JOIN knowledge_sources ks ON ks.id = c.source_id
      WHERE combined.lexical_rank IS NOT NULL OR combined.semantic_similarity >= $9
      ORDER BY combined.score DESC
      LIMIT $10`,
    [
      vectorLiteral,
      embedded.profileKey,
      dimension,
      candidateLimit,
      lexicalQuery,
      semanticWeight,
      keywordWeight,
      rrfK,
      config.retrieval.minSemanticSimilarity,
      Math.max(config.retrieval.maxEvidence * 4, 20),
    ]
  );

  const rankedRows = isThesisSummaryQuestion(question.normalize('NFKC').toLocaleLowerCase())
    ? [...rows].sort((left, right) =>
        summaryHeadingPriority(right.heading) - summaryHeadingPriority(left.heading) || Number(right.score) - Number(left.score)
      )
    : rows;
  const diversified: CandidateRow[] = [];
  const sourceCounts = new Map<string, number>();
  let tokenBudget = 0;
  for (const row of rankedRows) {
    const count = sourceCounts.get(row.source_id) ?? 0;
    if (count >= config.retrieval.maxChunksPerSource) continue;
    const tokens = Math.ceil(row.content.length / 4);
    if (diversified.length && tokenBudget + tokens > config.retrieval.evidenceTokenBudget) continue;
    diversified.push(row);
    sourceCounts.set(row.source_id, count + 1);
    tokenBudget += tokens;
    if (diversified.length >= config.retrieval.maxEvidence) break;
  }

  const expanded = await expandAdjacentContent(diversified, config.retrieval.evidenceTokenBudget);
  const assetMap = await loadAssets(expanded.map((entry) => entry.id));
  const generation = await pool.query<{ id: string }>(
    `SELECT id FROM knowledge_generations WHERE status = 'published' ORDER BY published_at DESC LIMIT 1`
  );

  return {
    evidence: expanded.map((row, index) => ({
      evidenceId: `S${index + 1}`,
      chunkId: row.id,
      sourceId: row.source_id,
      sourceVersionId: row.source_version_id,
      sourceTitle: row.source_title,
      visibility: row.visibility,
      ordinal: row.ordinal,
      heading: row.heading,
      content: row.content,
      pageStart: row.page_start,
      pageEnd: row.page_end,
      semanticSimilarity: row.semantic_similarity === null ? null : Number(row.semantic_similarity),
      lexicalRank: row.lexical_rank === null ? null : Number(row.lexical_rank),
      score: Number(row.score),
      assets: assetMap.get(row.id) ?? [],
    })),
    profileKey: embedded.profileKey,
    embeddingModelId: embedded.modelId,
    topSemanticSimilarity: Math.max(0, ...rows.map((row) => Number(row.semantic_similarity ?? 0))),
    generationId: generation.rows[0]?.id ?? 'none',
  };
}

const LEXICAL_STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'can', 'do', 'does', 'for', 'how', 'is', 'of', 'the', 'to', 'what', 'with', 'you', 'your',
  'ada', 'apa', 'apakah', 'bagaimana', 'beri', 'berikan', 'dan', 'dari', 'di', 'itu', 'ke', 'saja', 'saya', 'tentang', 'tolong', 'untuk', 'yang',
]);

/** Build an OR query so natural filler words do not eliminate otherwise strong keyword matches. */
export function buildLexicalQuery(question: string): string {
  const normalized = question.normalize('NFKC').toLocaleLowerCase();
  const tokens = normalized
    .match(/[\p{L}\p{N}]+/gu) ?? [];
  const meaningful = [...new Set(tokens.filter((token) => token.length > 1 && !LEXICAL_STOP_WORDS.has(token)))];
  const asksForSummary = isThesisSummaryQuestion(normalized);
  if (asksForSummary) meaningful.push('abstrak', 'abstract', 'tujuan', 'hasil');
  const limited = [...new Set(meaningful)].slice(0, 16);
  return limited.length ? limited.join(' OR ') : question;
}

/** Give semantic retrieval the concepts a short colloquial thesis-summary question leaves implicit. */
export function expandRetrievalQuestion(question: string): string {
  return isThesisSummaryQuestion(question.normalize('NFKC').toLocaleLowerCase())
    ? `${question} ABSTRAK ABSTRACT tujuan metode hasil kesimpulan`
    : question;
}

function isThesisSummaryQuestion(normalized: string): boolean {
  return !/\b(daftar\s+isi|table\s+of\s+contents)\b/i.test(normalized) &&
    (/\b(isi|ringkasan|rangkuman|summary)\b.*\b(skripsi|tesis|thesis)\b/i.test(normalized) ||
      /\b(skripsi|tesis|thesis)\b.*\b(isi|ringkasan|rangkuman|summary)\b/i.test(normalized));
}

export function summaryHeadingPriority(heading: string | null): number {
  if (!heading) return 0;
  if (/^\s*(abstrak|abstract)\s*$/i.test(heading)) return 2;
  return /\b(tujuan|metode|method|hasil|result|kesimpulan|conclusion)\b/i.test(heading) ? 1 : 0;
}

async function expandAdjacentContent(rows: CandidateRow[], budget: number): Promise<CandidateRow[]> {
  let used = rows.reduce((sum, row) => sum + Math.ceil(row.content.length / 4), 0);
  const result: CandidateRow[] = [];
  for (const row of rows) {
    const adjacent = await pool.query<{ ordinal: number; content: string }>(
      `SELECT ordinal, content
         FROM knowledge_chunks
        WHERE source_version_id = $1 AND ordinal BETWEEN $2 AND $3
        ORDER BY ordinal`,
      [row.source_version_id, Math.max(0, row.ordinal - 1), row.ordinal + 1]
    );
    const extras = adjacent.rows.filter((entry) => entry.ordinal !== row.ordinal);
    let content = row.content;
    for (const extra of extras) {
      const tokens = Math.ceil(extra.content.length / 4);
      if (used + tokens > budget) continue;
      content = extra.ordinal < row.ordinal ? `${extra.content}\n\n${content}` : `${content}\n\n${extra.content}`;
      used += tokens;
    }
    result.push({ ...row, content });
  }
  return result;
}

async function loadAssets(chunkIds: string[]): Promise<Map<string, EvidenceAsset[]>> {
  const map = new Map<string, EvidenceAsset[]>();
  if (chunkIds.length === 0) return map;
  const { rows } = await pool.query<{
    chunk_id: string;
    id: string;
    kind: EvidenceAsset['kind'];
    storage_path: string | null;
    external_url: string | null;
    mime_type: string | null;
    file_name: string | null;
    title: string | null;
    caption: string | null;
    alt_text: string | null;
    page: number | null;
  }>(
    `SELECT ca.chunk_id, ka.id, ka.kind, ka.storage_path, ka.external_url, ka.mime_type,
            ka.file_name, ka.title, ka.caption, ka.alt_text, ka.page
       FROM chunk_assets ca
       JOIN knowledge_assets ka ON ka.id = ca.asset_id
      WHERE ca.chunk_id = ANY($1::uuid[]) AND ka.approved = TRUE`,
    [chunkIds]
  );
  for (const row of rows) {
    const list = map.get(row.chunk_id) ?? [];
    list.push({
      id: row.id,
      kind: row.kind,
      storagePath: row.storage_path,
      externalUrl: row.external_url,
      mimeType: row.mime_type,
      fileName: row.file_name,
      title: row.title,
      caption: row.caption,
      altText: row.alt_text,
      page: row.page,
    });
    map.set(row.chunk_id, list);
  }
  return map;
}

export function reciprocalRankFusion(input: {
  semanticRank?: number | null;
  lexicalRank?: number | null;
  semanticWeight?: number;
  keywordWeight?: number;
  k?: number;
}): number {
  const semantic = input.semanticRank ? (input.semanticWeight ?? 0.7) / ((input.k ?? 60) + input.semanticRank) : 0;
  const lexical = input.lexicalRank ? (input.keywordWeight ?? 0.3) / ((input.k ?? 60) + input.lexicalRank) : 0;
  return semantic + lexical;
}
