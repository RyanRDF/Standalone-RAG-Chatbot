'use client';

import { useCallback, useEffect, useState } from 'react';
import AdminShell, { ErrorNote } from '@/ui/admin/AdminShell';

interface Provider { id: string; name: string; kind: string; base_url: string; is_active: boolean; last_test_succeeded: boolean | null; profiles: { capability: string; modelId: string }[] }
export default function ProvidersPage() {
  const [providers, setProviders] = useState<Provider[]>([]); const [environment, setEnvironment] = useState<{ available: boolean; name: string; answerModel: string; embeddingModel: string } | null>(null);
  const [form, setForm] = useState({ name: 'OpenAI', kind: 'openai', baseUrl: '', apiKey: '', answerModel: 'gpt-4o-mini', embeddingModel: 'text-embedding-3-small', visionModel: 'gpt-4o-mini', embeddingDimensions: 1536, maxOutputTokens: 500 });
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { const r = await fetch('/api/admin/providers'); const d = await r.json(); if (r.ok) { setProviders(d.connections); setEnvironment(d.environment); } else setError(d.error); }, []);
  useEffect(() => { void load(); }, [load]);
  async function save() { setBusy(true); setError(null); const r = await fetch('/api/admin/providers', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...form, kind: form.kind, headers: {} }) }); const d = await r.json(); if (!r.ok) setError(typeof d.error === 'string' ? d.error : JSON.stringify(d.error)); else { setForm(v => ({ ...v, apiKey: '' })); await load(); } setBusy(false); }
  return <AdminShell title="AI providers" description="Development can use an environment key; published production settings use encrypted dashboard credentials.">
    <ErrorNote message={error} />
    <div className={`mb-6 rounded-xl border p-4 ${environment?.available ? 'border-emerald-200 bg-emerald-50' : 'border-amber-200 bg-amber-50'}`}>
      <p className="font-medium">Development OpenAI: {environment?.available ? 'available' : 'not configured'}</p>
      <p className="text-sm text-slate-600">The key is never copied to the database or displayed. Defaults: {environment?.answerModel ?? 'gpt-4o-mini'} / {environment?.embeddingModel ?? 'text-embedding-3-small'}.</p>
    </div>
    <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Connect provider</h2>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <Field label="Connection name" value={form.name} onChange={name => setForm({ ...form, name })} /><label className="text-sm">Type<select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value })} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2"><option value="openai">OpenAI</option><option value="openai_compatible">OpenAI compatible</option></select></label>
        <Field label="Base URL" value={form.baseUrl} placeholder="https://api.openai.com/v1" onChange={baseUrl => setForm({ ...form, baseUrl })} /><Field label="API key" type="password" value={form.apiKey} onChange={apiKey => setForm({ ...form, apiKey })} />
        <Field label="Answer model" value={form.answerModel} onChange={answerModel => setForm({ ...form, answerModel })} /><Field label="Embedding model" value={form.embeddingModel} onChange={embeddingModel => setForm({ ...form, embeddingModel })} /><Field label="Vision model" value={form.visionModel} onChange={visionModel => setForm({ ...form, visionModel })} />
      </div><button onClick={save} disabled={busy || !form.apiKey} className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-40">{busy ? 'Testing…' : 'Test and activate'}</button>
    </section>
    <div className="space-y-2">{providers.map(p => <div key={p.id} className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex justify-between"><strong>{p.name}</strong><span className={p.is_active ? 'text-emerald-600' : 'text-slate-400'}>{p.is_active ? 'active' : 'inactive'}</span></div><p className="mt-1 text-sm text-slate-500">{p.kind} · {p.base_url}</p><p className="mt-2 text-xs text-slate-500">{p.profiles.map(x => `${x.capability}: ${x.modelId}`).join(' · ')}</p></div>)}</div>
  </AdminShell>;
}
function Field({ label, value, onChange, type='text', placeholder }: { label: string; value: string; onChange:(v:string)=>void; type?: string; placeholder?: string }) { return <label className="text-sm">{label}<input type={type} value={value} placeholder={placeholder} onChange={e=>onChange(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2" /></label>; }
