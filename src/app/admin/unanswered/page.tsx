'use client';

/**
 * Questions the knowledge base could not answer.
 *
 * This is the feedback loop: visitors show you the gaps, you fill them. Writing
 * an answer here creates the knowledge entry, closes the question, and clears
 * the cached non-answer in one action.
 */

import { useCallback, useEffect, useState } from 'react';
import AdminShell, { ErrorNote, StatCard } from '@/ui/admin/AdminShell';

interface Question {
  id: number;
  question_text: string;
  language: string;
  status: 'new' | 'answered' | 'dismissed';
  capture_reason: string;
  frequency: number;
  last_seen_at: string;
}

type StatusFilter = '' | 'new' | 'answered' | 'dismissed' | 'all';

interface AnswerDraft {
  questionId: number;
  title: string;
  content: string;
  category: string;
  alsoRelated: boolean;
}

export default function UnansweredPage() {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [counts, setCounts] = useState({ new: 0, answered: 0, dismissed: 0 });
  const [status, setStatus] = useState<StatusFilter>('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<AnswerDraft | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (search) params.set('search', search);

      const response = await fetch(`/api/admin/unanswered?${params}`);
      const data = await response.json();

      if (!response.ok) {
        setError(data.error ?? 'Could not load the questions.');
        return;
      }

      setQuestions(data.questions);
      setCounts(data.counts);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setIsLoading(false);
    }
  }, [status, search]);

  useEffect(() => {
    load();
  }, [load]);

  async function submitAnswer() {
    if (!draft || !draft.title.trim() || !draft.content.trim()) return;

    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch(`/api/admin/unanswered/${draft.questionId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: draft.title,
          content: draft.content,
          category: draft.category,
          alsoRelated: draft.alsoRelated,
        }),
      });

      const data = await response.json();
      if (!response.ok) {
        setError(data.error ?? 'Could not save the answer.');
        return;
      }

      if (data.embedded === false) {
        setError('Answer saved, but embedding failed — run `npm run db:embed` to make it findable.');
      }

      setDraft(null);
      await load();
    } catch {
      setError('Could not reach the server.');
    } finally {
      setIsSaving(false);
    }
  }

  async function dismiss(id: number) {
    await fetch(`/api/admin/unanswered/${id}`, { method: 'PATCH' });
    await load();
  }

  return (
    <AdminShell
      title="Unanswered questions"
      description="What visitors asked that the knowledge base could not cover."
    >
      <ErrorNote message={error} />

      <div className="mb-5 grid grid-cols-3 gap-4">
        <StatCard label="Awaiting review" value={counts.new} />
        <StatCard label="Answered" value={counts.answered} />
        <StatCard label="Dismissed" value={counts.dismissed} />
      </div>

      <div className="mb-4 flex flex-wrap gap-3">
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search questions..."
          className="min-w-64 flex-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-slate-400"
        />
        <select
          value={status}
          onChange={(event) => setStatus(event.target.value as StatusFilter)}
          className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm outline-none focus:border-slate-400"
        >
          <option value="">Review list</option>
          <option value="new">New only</option>
          <option value="answered">Answered</option>
          <option value="dismissed">Dismissed</option>
          <option value="all">Everything</option>
        </select>
      </div>

      {isLoading ? (
        <p className="py-10 text-center text-sm text-slate-400">Loading...</p>
      ) : questions.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-300 py-12 text-center text-sm text-slate-400">
          Nothing here — the knowledge base is covering what visitors ask.
        </p>
      ) : (
        <ul className="space-y-2">
          {questions.map((question) => (
            <li key={question.id} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-slate-900">{question.question_text}</p>
                  <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-slate-400">
                    <span>asked {question.frequency}x</span>
                    <span>{new Date(question.last_seen_at).toLocaleString()}</span>
                    <span>{question.language}</span>
                    <span title="Which signal flagged this question">{question.capture_reason}</span>
                    {question.status !== 'new' && (
                      <span className="font-medium text-slate-500">{question.status}</span>
                    )}
                  </p>
                </div>

                {question.status === 'new' && (
                  <div className="flex shrink-0 gap-1 text-sm">
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          questionId: question.id,
                          // The visitor's own words make a serviceable title.
                          title: question.question_text.slice(0, 120),
                          content: '',
                          category: '',
                          alsoRelated: false,
                        })
                      }
                      className="rounded bg-slate-900 px-3 py-1.5 font-medium text-white transition hover:bg-slate-800"
                    >
                      Answer
                    </button>
                    <button
                      type="button"
                      onClick={() => dismiss(question.id)}
                      className="rounded px-2 py-1 text-slate-500 transition hover:bg-slate-100"
                    >
                      Dismiss
                    </button>
                  </div>
                )}
              </div>

              {draft?.questionId === question.id && (
                <AnswerForm
                  draft={draft}
                  isSaving={isSaving}
                  onChange={setDraft}
                  onCancel={() => setDraft(null)}
                  onSubmit={submitAnswer}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </AdminShell>
  );
}

function AnswerForm({
  draft,
  isSaving,
  onChange,
  onCancel,
  onSubmit,
}: {
  draft: AnswerDraft;
  isSaving: boolean;
  onChange: (draft: AnswerDraft) => void;
  onCancel: () => void;
  onSubmit: () => void;
}) {
  return (
    <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
      <input
        value={draft.title}
        onChange={(event) => onChange({ ...draft, title: event.target.value })}
        placeholder="Entry title"
        className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm outline-none focus:border-slate-400"
      />
      <input
        value={draft.category}
        onChange={(event) => onChange({ ...draft, category: event.target.value })}
        placeholder="Category (optional)"
        className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm outline-none focus:border-slate-400"
      />
      <textarea
        value={draft.content}
        onChange={(event) => onChange({ ...draft, content: event.target.value })}
        rows={5}
        placeholder="The answer. This becomes a knowledge-base entry the bot can retrieve."
        className="w-full rounded-lg border border-slate-200 px-3.5 py-2 text-sm outline-none focus:border-slate-400"
      />

      <label className="flex items-center gap-2 text-sm text-slate-600">
        <input
          type="checkbox"
          checked={draft.alsoRelated}
          onChange={(event) => onChange({ ...draft, alsoRelated: event.target.checked })}
        />
        Also close questions that ask the same thing in different words
      </label>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onSubmit}
          disabled={isSaving || !draft.title.trim() || !draft.content.trim()}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:opacity-40"
        >
          {isSaving ? 'Saving...' : 'Add to knowledge base'}
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
