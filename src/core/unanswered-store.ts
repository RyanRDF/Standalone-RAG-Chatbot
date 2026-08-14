/**
 * Storage for the unanswered-question feedback loop.
 *
 * Capture is one atomic upsert against a partial unique index over
 * `status = 'new'`. Repeats of a question that is still awaiting review
 * increment `frequency` on the existing row, so the dashboard shows what
 * visitors actually keep asking. Because the index only covers `new`, a
 * question identical to one already answered or dismissed starts a fresh row
 * rather than reopening a closed one.
 */

import pool from '@/core/db';
import { normalizeQuestion } from '@/core/cache';
import type { CaptureReason } from '@/core/unanswered';
import type { DetectedLanguage } from '@/core/language';

/** Longest question text stored, in characters. */
const MAX_QUESTION_LENGTH = 1000;

export type QuestionStatus = 'new' | 'answered' | 'dismissed';

/** A question as the dashboard sees it. Timestamps are ISO strings. */
export interface UnansweredQuestion {
  id: number;
  question_text: string;
  normalized_text: string;
  language: DetectedLanguage;
  status: QuestionStatus;
  capture_reason: CaptureReason;
  frequency: number;
  created_at: string;
  last_seen_at: string;
  answered_at: string | null;
  dismissed_at: string | null;
}

/** The same row as the driver returns it, with real `Date` objects. */
type QuestionRow = Omit<
  UnansweredQuestion,
  'created_at' | 'last_seen_at' | 'answered_at' | 'dismissed_at'
> & {
  created_at: Date;
  last_seen_at: Date;
  answered_at: Date | null;
  dismissed_at: Date | null;
};

const SELECT_COLUMNS = `id, question_text, normalized_text, language, status,
                        capture_reason, frequency, created_at, last_seen_at,
                        answered_at, dismissed_at`;

function toQuestion(row: QuestionRow): UnansweredQuestion {
  return {
    ...row,
    created_at: row.created_at.toISOString(),
    last_seen_at: row.last_seen_at.toISOString(),
    answered_at: row.answered_at?.toISOString() ?? null,
    dismissed_at: row.dismissed_at?.toISOString() ?? null,
  };
}

/**
 * Record a question the knowledge base could not answer.
 *
 * Best-effort by contract: the caller runs this after the visitor already has
 * their reply, and swallows any error.
 */
export async function captureUnanswered(
  questionText: string,
  language: DetectedLanguage,
  reason: CaptureReason
): Promise<void> {
  const text = questionText.slice(0, MAX_QUESTION_LENGTH);
  const normalized = normalizeQuestion(questionText);
  if (!normalized) return;

  await pool.query(
    `INSERT INTO unanswered_questions
       (question_text, normalized_text, language, status, frequency, capture_reason)
     VALUES ($1, $2, $3, 'new', 1, $4)
     ON CONFLICT (normalized_text) WHERE status = 'new'
     DO UPDATE SET frequency      = unanswered_questions.frequency + 1,
                   last_seen_at   = NOW(),
                   capture_reason = EXCLUDED.capture_reason`,
    [text, normalized, language, reason]
  );
}

export interface ListFilters {
  /** Omit for the review list (everything except dismissed). */
  status?: QuestionStatus | 'all';
  /** Case-insensitive substring of the question text. */
  search?: string;
}

export interface ListResult {
  questions: UnansweredQuestion[];
  /** Totals across all rows, unaffected by the filters above. */
  counts: Record<QuestionStatus, number>;
}

/** Questions for the dashboard, newest activity first. */
export async function listUnanswered(filters: ListFilters = {}): Promise<ListResult> {
  const conditions: string[] = [];
  const values: unknown[] = [];

  if (filters.status === undefined) {
    conditions.push(`status <> 'dismissed'`);
  } else if (filters.status !== 'all') {
    values.push(filters.status);
    conditions.push(`status = $${values.length}`);
  }

  if (filters.search) {
    values.push(filters.search);
    conditions.push(`question_text ILIKE '%' || $${values.length} || '%'`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const questions = await pool.query<QuestionRow>(
    `SELECT ${SELECT_COLUMNS}
       FROM unanswered_questions
       ${where}
      ORDER BY last_seen_at DESC`,
    values
  );

  const totals = await pool.query<{ status: QuestionStatus; count: string }>(
    `SELECT status, COUNT(*) AS count FROM unanswered_questions GROUP BY status`
  );

  const counts: Record<QuestionStatus, number> = { new: 0, answered: 0, dismissed: 0 };
  for (const row of totals.rows) {
    counts[row.status] = Number(row.count);
  }

  return { questions: questions.rows.map(toQuestion), counts };
}

/** Load one question, or `null` when the id does not exist. */
export async function getQuestion(id: number): Promise<UnansweredQuestion | null> {
  const { rows } = await pool.query<QuestionRow>(
    `SELECT ${SELECT_COLUMNS} FROM unanswered_questions WHERE id = $1`,
    [id]
  );
  return rows[0] ? toQuestion(rows[0]) : null;
}

/**
 * Mark a question as not worth answering.
 *
 * @returns `not_found` when the id is unknown, `already_dismissed` when it was
 *   dismissed before, otherwise `ok`.
 */
export async function dismissQuestion(
  id: number
): Promise<'ok' | 'not_found' | 'already_dismissed'> {
  const updated = await pool.query(
    `UPDATE unanswered_questions
        SET status = 'dismissed', dismissed_at = NOW()
      WHERE id = $1 AND status <> 'dismissed'`,
    [id]
  );

  if (updated.rowCount && updated.rowCount > 0) return 'ok';

  const exists = await pool.query('SELECT 1 FROM unanswered_questions WHERE id = $1', [id]);
  return exists.rowCount ? 'already_dismissed' : 'not_found';
}

/** Flip questions to `answered`. */
export async function markAnswered(ids: number[]): Promise<void> {
  if (ids.length === 0) return;

  await pool.query(
    `UPDATE unanswered_questions
        SET status = 'answered', answered_at = NOW()
      WHERE id = ANY($1)`,
    [ids]
  );
}

/** Every `new` question apart from `excludeId`, for related-question matching. */
export async function listOpenQuestions(
  excludeId: number
): Promise<Array<{ id: number; normalized_text: string }>> {
  const { rows } = await pool.query<{ id: number; normalized_text: string }>(
    `SELECT id, normalized_text FROM unanswered_questions WHERE status = 'new' AND id <> $1`,
    [excludeId]
  );
  return rows;
}
