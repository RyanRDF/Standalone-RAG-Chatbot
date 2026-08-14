'use client';

/**
 * Semantic cache monitor.
 *
 * Active entries are the ones actually saving money — each hit is a question
 * answered without calling the model. Pending entries are still collecting asks
 * against CACHE_MIN_FREQUENCY.
 */

import { useCallback, useEffect, useState } from 'react';
import AdminShell, { ErrorNote, StatCard } from '@/ui/admin/AdminShell';

interface CacheStats {
  totalEntries: number;
  activeEntries: number;
  pendingEntries: number;
  expiredEntries: number;
  memoryEntries: number;
  config: {
    ttlHours: number;
    minFrequency: number;
    similarityThreshold: number;
  };
  topEntries: Array<{
    cacheKey: string;
    question: string;
    hitCount: number;
    askCount: number;
    expiresAt: string;
  }>;
}

export default function CachePage() {
  const [stats, setStats] = useState<CacheStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const response = await fetch('/api/admin/cache');
      const data = await response.json();

      if (!response.ok) {
        setError(data.error ?? 'Could not read cache statistics.');
        return;
      }
      setStats(data);
    } catch {
      setError('Could not reach the server.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function clearCache() {
    const confirmed = window.confirm(
      'Empty the cache? Every question will be answered by the model again, which costs tokens.'
    );
    if (!confirmed) return;

    await fetch('/api/admin/cache', { method: 'DELETE' });
    await load();
  }

  return (
    <AdminShell
      title="Semantic cache"
      description="Answers reused instead of calling the model again."
      actions={
        <>
          <button
            type="button"
            onClick={load}
            disabled={isLoading}
            className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
          >
            Refresh
          </button>
          <button
            type="button"
            onClick={clearCache}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-red-700"
          >
            Empty cache
          </button>
        </>
      }
    >
      <ErrorNote message={error} />

      {stats && (
        <>
          <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
            <StatCard label="Active" value={stats.activeEntries} hint="served from cache" />
            <StatCard
              label="Pending"
              value={stats.pendingEntries}
              hint={`need ${stats.config.minFrequency} ask(s)`}
            />
            <StatCard label="Expired" value={stats.expiredEntries} hint="awaiting overwrite" />
            <StatCard label="In memory" value={stats.memoryEntries} hint="this process" />
          </div>

          <div className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="mb-3 font-semibold text-slate-900">Settings</h2>
            <dl className="grid grid-cols-3 gap-4 text-sm">
              <Setting label="Time to live" value={`${stats.config.ttlHours} hours`} />
              <Setting
                label="Frequency gate"
                value={
                  stats.config.minFrequency <= 1
                    ? 'off — cache on first ask'
                    : `${stats.config.minFrequency} asks`
                }
              />
              <Setting
                label="Paraphrase match"
                value={`cosine >= ${stats.config.similarityThreshold}`}
              />
            </dl>
            <p className="mt-3 text-xs text-slate-400">
              Change with CACHE_TTL_HOURS, CACHE_MIN_FREQUENCY and CACHE_SIMILARITY_THRESHOLD, then
              restart the server.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="mb-3 font-semibold text-slate-900">Most reused answers</h2>

            {stats.topEntries.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">The cache is empty.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-400">
                    <tr>
                      <th className="pb-2 pr-4 font-medium">Question</th>
                      <th className="pb-2 pr-4 text-right font-medium">Served</th>
                      <th className="pb-2 pr-4 text-right font-medium">Asked</th>
                      <th className="pb-2 font-medium">Expires</th>
                    </tr>
                  </thead>
                  <tbody>
                    {stats.topEntries.map((entry) => (
                      <tr key={entry.cacheKey} className="border-b border-slate-100 last:border-0">
                        <td className="max-w-md py-2.5 pr-4 text-slate-700">
                          <span className="line-clamp-2">{entry.question}</span>
                        </td>
                        <td className="py-2.5 pr-4 text-right font-medium text-slate-900">
                          {entry.hitCount}
                        </td>
                        <td className="py-2.5 pr-4 text-right text-slate-500">{entry.askCount}</td>
                        <td className="py-2.5 whitespace-nowrap text-slate-500">
                          {new Date(entry.expiresAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </AdminShell>
  );
}

function Setting({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-slate-400">{label}</dt>
      <dd className="mt-0.5 text-slate-700">{value}</dd>
    </div>
  );
}
