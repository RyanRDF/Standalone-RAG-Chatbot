'use client';

import { useCallback, useEffect, useState } from 'react';
import AdminShell, { ErrorNote } from '@/ui/admin/AdminShell';

interface Provider {
  id: string;
  name: string;
  kind: string;
  base_url: string;
  is_active: boolean;
  last_tested_at: string | null;
  last_test_succeeded: boolean | null;
  profiles: { capability: string; modelId: string }[];
}
interface EnvironmentStatus { available: boolean; name: string; answerModel: string; embeddingModel: string }

export default function ProvidersPage() {
  const [providers, setProviders] = useState<Provider[]>([]);
  const [environment, setEnvironment] = useState<EnvironmentStatus | null>(null);
  const [form, setForm] = useState({ name: 'OpenAI production', kind: 'openai', baseUrl: '', apiKey: '', answerModel: 'gpt-4o-mini', embeddingModel: 'text-embedding-3-small', visionModel: 'gpt-4o-mini', embeddingDimensions: 1536, maxOutputTokens: 500 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch('/api/admin/providers');
    const data = await response.json();
    if (response.ok) { setProviders(data.connections); setEnvironment(data.environment); }
    else setError(data.error);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function runAction(body: Record<string, unknown>, busyKey: string) {
    setBusy(busyKey); setError(null); setNotice(null);
    try {
      const response = await fetch('/api/admin/providers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : JSON.stringify(data.error));
      setNotice(data.message ?? 'Connection tested successfully.');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not test the connection.'); }
    finally { setBusy(null); }
  }

  async function save() {
    setBusy('save'); setError(null); setNotice(null);
    try {
      const response = await fetch('/api/admin/providers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, headers: {} }) });
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : JSON.stringify(data.error));
      setForm(value => ({ ...value, apiKey: '' }));
      setNotice('Provider tested, saved, and activated.');
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not connect the provider.'); }
    finally { setBusy(null); }
  }

  const savedProviderActive = providers.some(provider => provider.is_active && provider.profiles.some(profile => profile.capability === 'answer'));

  return <AdminShell title="AI providers" description="Choose where the chatbot gets its answer, embedding, and vision models.">
    <ErrorNote message={error} />
    {notice && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">{notice}</div>}

    <section className={`mb-6 rounded-xl border p-5 ${environment?.available ? 'border-emerald-200 bg-emerald-50' : savedProviderActive ? 'border-blue-200 bg-blue-50' : 'border-amber-200 bg-amber-50'}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 rounded-full ${environment?.available ? 'bg-emerald-500' : savedProviderActive ? 'bg-blue-500' : 'bg-amber-500'}`} /><h2 className="font-semibold text-slate-900">Local development (.env)</h2></div>
          <p className="mt-2 max-w-2xl text-sm text-slate-600">
            {environment?.available
              ? <>OPENAI_API_KEY was detected. While running locally, this key is used automatically and you do not need to enter it again below.</>
              : savedProviderActive
                ? <>No development <code>.env</code> key is set. The active saved provider below is used instead; this is a valid configuration.</>
                : <>No provider is available. Add OPENAI_API_KEY to <code>.env.local</code> and restart, or save and activate a provider below.</>}
          </p>
          {environment?.available && <p className="mt-1 text-xs text-slate-500">Answer: {environment.answerModel} · Embedding: {environment.embeddingModel}</p>}
        </div>
        <button type="button" onClick={() => runAction({ action: 'test_environment' }, 'environment')} disabled={!environment?.available || busy !== null} className="rounded-lg border border-emerald-300 bg-white px-4 py-2 text-sm font-medium text-emerald-700 shadow-sm disabled:cursor-not-allowed disabled:opacity-50">
          {busy === 'environment' ? 'Testing connection…' : 'Test .env connection'}
        </button>
      </div>
    </section>

    <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex items-start gap-3"><span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-semibold text-white">2</span><div><h2 className="font-semibold text-slate-900">Add a saved provider</h2><p className="mt-1 text-sm text-slate-500">Use this for production or an OpenAI-compatible service. The key is encrypted in the database. Saving first tests the connection, then activates it.</p></div></div>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <Field label="Connection name" hint="A label only your admins will see." value={form.name} onChange={name => setForm({ ...form, name })} />
        <label className="text-sm font-medium text-slate-700">Provider type<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal"><option value="openai">OpenAI</option><option value="openai_compatible">OpenAI-compatible</option></select><span className="mt-1 block text-xs font-normal text-slate-400">Choose compatible for services that expose an OpenAI-style API.</span></label>
        <Field label="Base URL" hint={form.kind === 'openai' ? 'Optional; defaults to the official OpenAI API.' : 'Required, usually ending in /v1.'} value={form.baseUrl} placeholder="https://api.openai.com/v1" onChange={baseUrl => setForm({ ...form, baseUrl })} />
        <Field label="API key" hint="Required only for this saved connection; it is never displayed again." type="password" value={form.apiKey} placeholder="Paste provider API key" onChange={apiKey => setForm({ ...form, apiKey })} />
        <Field label="Answer model" hint="Generates the chatbot response." value={form.answerModel} onChange={answerModel => setForm({ ...form, answerModel })} />
        <Field label="Embedding model" hint="Turns documents and questions into searchable vectors." value={form.embeddingModel} onChange={embeddingModel => setForm({ ...form, embeddingModel })} />
        <Field label="Vision model" hint="Understands images extracted from documents." value={form.visionModel} onChange={visionModel => setForm({ ...form, visionModel })} />
      </div>
      <button type="button" onClick={save} disabled={busy !== null || !form.apiKey.trim()} className="mt-5 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-40">{busy === 'save' ? 'Testing before activation…' : 'Test, save & activate'}</button>
      {!form.apiKey.trim() && <p className="mt-2 text-xs text-slate-400">Enter an API key to enable this button. For localhost with a detected .env key, use “Test .env connection” above instead.</p>}
    </section>

    <section><h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Saved providers</h2>
      <div className="space-y-3">
        {providers.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400">No saved providers yet. Local development can still use the .env connection above.</p>}
        {providers.map(provider => <article key={provider.id} className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-start justify-between gap-4"><div><div className="flex flex-wrap items-center gap-2"><strong>{provider.name}</strong><Status active={provider.is_active}>{provider.is_active ? 'Active' : 'Inactive'}</Status><Status active={provider.last_test_succeeded === true}>{provider.last_test_succeeded === null ? 'Not tested' : provider.last_test_succeeded ? 'Test passed' : 'Test failed'}</Status></div><p className="mt-1 text-sm text-slate-500">{provider.kind} · {provider.base_url}</p><p className="mt-2 text-xs text-slate-500">{provider.profiles.map(item => `${item.capability}: ${item.modelId}`).join(' · ')}</p>{provider.last_tested_at && <p className="mt-1 text-xs text-slate-400">Last tested {new Date(provider.last_tested_at).toLocaleString()}</p>}</div>
            <button type="button" onClick={() => runAction({ action: 'test_saved', id: provider.id }, provider.id)} disabled={busy !== null} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 disabled:opacity-40">{busy === provider.id ? 'Testing…' : 'Test connection'}</button>
          </div>
        </article>)}
      </div>
    </section>
  </AdminShell>;
}

function Field({ label, hint, value, onChange, type = 'text', placeholder }: { label: string; hint: string; value: string; onChange: (value: string) => void; type?: string; placeholder?: string }) {
  return <label className="text-sm font-medium text-slate-700">{label}<input type={type} value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" /><span className="mt-1 block text-xs font-normal text-slate-400">{hint}</span></label>;
}
function Status({ active, children }: { active: boolean; children: React.ReactNode }) { return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{children}</span>; }
