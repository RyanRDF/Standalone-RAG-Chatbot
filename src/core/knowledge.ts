/**
 * Knowledge-base CRUD.
 *
 * The one rule worth remembering: retrieval ignores rows with a NULL embedding,
 * so an entry saved without one is invisible to the bot. Every write here
 * re-embeds the entry. Embedding is deliberately non-fatal — losing the text
 * because OpenAI had a bad minute would be worse — so a failed embedding leaves
 * the row saved but unsearchable, which `hasEmbedding` surfaces in the
 * dashboard and `npm run db:embed` repairs.
 */

import pool from '@/core/db';
import { embed, toVectorLiteral } from '@/core/embeddings';

export interface KnowledgeEntry {
  id: number;
  title: string;
  content: string;
  category: string | null;
  isActive: boolean;
  /** False when the entry cannot be retrieved yet. */
  hasEmbedding: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeInput {
  title: string;
  content: string;
  category?: string | null;
  isActive?: boolean;
}

/** Row shape returned by the queries below. */
interface KnowledgeRow {
  id: number;
  title: string;
  content: string;
  category: string | null;
  is_active: boolean;
  has_embedding: boolean;
  created_at: Date;
  updated_at: Date;
}

const SELECT_COLUMNS = `id, title, content, category, is_active,
                        (embedding IS NOT NULL) AS has_embedding,
                        created_at, updated_at`;

function toEntry(row: KnowledgeRow): KnowledgeEntry {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    category: row.category,
    isActive: row.is_active,
    hasEmbedding: row.has_embedding,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** List entries, optionally filtered by category or a text search. */
export async function listKnowledge(
  filters: { category?: string; search?: string } = {}
): Promise<{ entries: KnowledgeEntry[]; categories: string[] }> {
  const conditions: string[] = [];
  const values: string[] = [];

  if (filters.category) {
    values.push(filters.category);
    conditions.push(`category = $${values.length}`);
  }

  if (filters.search) {
    values.push(`%${filters.search}%`);
    conditions.push(`(title ILIKE $${values.length} OR content ILIKE $${values.length})`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const entries = await pool.query<KnowledgeRow>(
    `SELECT ${SELECT_COLUMNS} FROM chatbot_knowledge ${where} ORDER BY category NULLS LAST, title`,
    values
  );

  const categories = await pool.query<{ category: string }>(
    `SELECT DISTINCT category FROM chatbot_knowledge WHERE category IS NOT NULL ORDER BY category`
  );

  return {
    entries: entries.rows.map(toEntry),
    categories: categories.rows.map((row) => row.category),
  };
}

/** Insert an entry and embed it. */
export async function createKnowledge(input: KnowledgeInput): Promise<KnowledgeEntry> {
  const { rows } = await pool.query<KnowledgeRow>(
    `INSERT INTO chatbot_knowledge (title, content, category, is_active)
     VALUES ($1, $2, $3, $4)
     RETURNING ${SELECT_COLUMNS}`,
    [input.title.trim(), input.content.trim(), input.category?.trim() || null, input.isActive ?? true]
  );

  const entry = toEntry(rows[0]);
  entry.hasEmbedding = await refreshEmbedding(entry.id, entry.title, entry.content);
  return entry;
}

/** Update an entry. Only the fields present in `input` change. */
export async function updateKnowledge(
  id: number,
  input: Partial<KnowledgeInput>
): Promise<KnowledgeEntry | null> {
  const { rows } = await pool.query<KnowledgeRow>(
    `UPDATE chatbot_knowledge
        SET title      = COALESCE($2, title),
            content    = COALESCE($3, content),
            category   = COALESCE($4, category),
            is_active  = COALESCE($5, is_active),
            updated_at = NOW()
      WHERE id = $1
      RETURNING ${SELECT_COLUMNS}`,
    [
      id,
      input.title?.trim() ?? null,
      input.content?.trim() ?? null,
      input.category?.trim() ?? null,
      input.isActive ?? null,
    ]
  );

  if (rows.length === 0) return null;

  const entry = toEntry(rows[0]);

  // Only the text feeds the embedding, so an is-active toggle skips the call.
  if (input.title !== undefined || input.content !== undefined) {
    entry.hasEmbedding = await refreshEmbedding(entry.id, entry.title, entry.content);
  }

  return entry;
}

/** Delete an entry. Returns false when the id does not exist. */
export async function deleteKnowledge(id: number): Promise<boolean> {
  const result = await pool.query('DELETE FROM chatbot_knowledge WHERE id = $1', [id]);
  return (result.rowCount ?? 0) > 0;
}

/**
 * Re-embed one entry.
 *
 * @returns whether the entry now has a usable embedding. Never throws: the row
 *   is already saved, and a missing embedding is repairable.
 */
export async function refreshEmbedding(
  id: number,
  title: string,
  content: string
): Promise<boolean> {
  try {
    const vector = await embed(`${title} ${content}`, 'knowledge-embedding');
    await pool.query('UPDATE chatbot_knowledge SET embedding = $1 WHERE id = $2', [
      toVectorLiteral(vector),
      id,
    ]);
    return true;
  } catch (error) {
    console.error(`[knowledge] embedding entry #${id} failed — run: npm run db:embed`, error);
    return false;
  }
}
