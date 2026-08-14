'use client';

import { useCallback, useEffect, useState } from 'react';
import AdminShell, { ErrorNote } from '@/ui/admin/AdminShell';

interface Client { id: string; name: string; kind: 'browser' | 'server'; public_id: string; allowed_origins: string[]; requests_per_minute: number; is_active: boolean; last_used_at: string | null }

export default function ClientsPage() {
  const [clients, setClients] = useState<Client[]>([]);
  const [name, setName] = useState('Website chatbot');
  const [kind, setKind] = useState<'browser' | 'server'>('browser');
  const [origins, setOrigins] = useState('http://localhost:3000');
  const [rpm, setRpm] = useState(60);
  const [secret, setSecret] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => { const response = await fetch('/api/admin/clients'); const data = await response.json(); if (response.ok) setClients(data.clients); else setError(data.error); }, []);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    setBusy(true); setError(null);
    const response = await fetch('/api/admin/clients', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, kind, allowedOrigins: kind === 'browser' ? origins.split(/[,\n]/).map(value => value.trim()).filter(Boolean) : [], requestsPerMinute: rpm }) });
    const data = await response.json();
    if (!response.ok) setError(typeof data.error === 'string' ? data.error : JSON.stringify(data.error));
    else { setSecret(data.key); await load(); }
    setBusy(false);
  }
  async function revoke(id: string) { if (!confirm('Revoke this client? Requests using it will stop immediately.')) return; await fetch(`/api/admin/clients?id=${id}`, { method: 'DELETE' }); await load(); }
  async function rotate(id: string) { const response = await fetch('/api/admin/clients', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'rotate', id }) }); const data = await response.json(); if (response.ok) setSecret(data.key); else setError(data.error); }

  return <AdminShell title="API clients" description="Control which websites and backend services are allowed to call your chatbot API.">
    <ErrorNote message={error} />
    <section className="mb-6 rounded-xl border border-blue-200 bg-blue-50 p-5">
      <h2 className="font-semibold text-blue-950">What is an API client?</h2>
      <p className="mt-1 max-w-3xl text-sm text-blue-800">An API client is an access pass for an app that uses this chatbot. Create one for each website or backend integration, so you can limit traffic or revoke access without affecting the others.</p>
    </section>

    {secret && <div className="mb-5 rounded-xl border border-amber-300 bg-amber-50 p-4"><strong className="text-amber-900">Copy this server key now — it is shown only once.</strong><p className="mt-1 text-sm text-amber-800">Store it as a secret environment variable in your backend. Never put it in browser code or commit it to Git.</p><code className="mt-3 block break-all rounded-lg border border-amber-200 bg-white p-3 text-sm">{secret}</code><button type="button" onClick={() => navigator.clipboard.writeText(secret)} className="mt-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-sm font-medium text-amber-800">Copy key</button></div>}

    <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
      <h2 className="font-semibold text-slate-900">Create an access pass</h2>
      <p className="mt-1 text-sm text-slate-500">First choose where the API will be called from.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Choice selected={kind === 'browser'} title="Website / browser" description="For a chat widget running directly in a visitor's browser. Access is restricted to exact website origins; no secret key is exposed." onClick={() => setKind('browser')} />
        <Choice selected={kind === 'server'} title="Backend / server" description="For a private backend, automation, or mobile app server. It receives a secret Bearer key that must stay private." onClick={() => setKind('server')} />
      </div>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <label className="text-sm font-medium text-slate-700">Client name<input value={name} onChange={event => setName(event.target.value)} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" placeholder="e.g. Marketing website" /><span className="mt-1 block text-xs font-normal text-slate-400">A recognizable name for your team.</span></label>
        <label className="text-sm font-medium text-slate-700">Rate limit<input type="number" value={rpm} min={1} max={10000} onChange={event => setRpm(Number(event.target.value))} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-normal" /><span className="mt-1 block text-xs font-normal text-slate-400">Maximum API requests per minute for this client.</span></label>
        {kind === 'browser' && <label className="text-sm font-medium text-slate-700 md:col-span-2">Allowed website origins<textarea value={origins} onChange={event => setOrigins(event.target.value)} rows={3} className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2.5 font-mono text-sm font-normal" placeholder={'http://localhost:3000\nhttps://www.example.com'} /><span className="mt-1 block text-xs font-normal text-slate-400">One exact origin per line: protocol + domain + optional port. Do not include paths. For local testing, use the port where your website runs.</span></label>}
      </div>
      <button type="button" onClick={create} disabled={busy || !name.trim() || (kind === 'browser' && !origins.trim())} className="mt-5 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-40">{busy ? 'Creating…' : `Create ${kind === 'browser' ? 'browser client' : 'server key'}`}</button>
    </section>

    <section><h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-slate-500">Existing clients</h2><div className="space-y-3">
      {clients.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400">No API clients yet.</p>}
      {clients.map(client => <article key={client.id} className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><div className="flex items-center gap-2"><strong>{client.name}</strong><span className={`rounded-full px-2 py-0.5 text-xs ${client.is_active ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{client.is_active ? 'Active' : 'Revoked'}</span></div><p className="mt-1 text-sm text-slate-500">{client.kind === 'browser' ? 'Website / browser' : 'Backend / server'} · {client.requests_per_minute} requests/min</p><p className="mt-1 text-xs text-slate-400">Public ID: <code>{client.public_id}</code></p>{client.kind === 'browser' && <p className="mt-1 text-xs text-slate-500">Allowed: {client.allowed_origins.join(', ')}</p>}{client.last_used_at && <p className="mt-1 text-xs text-slate-400">Last used {new Date(client.last_used_at).toLocaleString()}</p>}</div><div className="flex gap-2">{client.kind === 'server' && client.is_active && <button type="button" onClick={() => rotate(client.id)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700">Rotate key</button>}{client.is_active && <button type="button" onClick={() => revoke(client.id)} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-600">Revoke</button>}</div></div></article>)}
    </div></section>
  </AdminShell>;
}

function Choice({ selected, title, description, onClick }: { selected: boolean; title: string; description: string; onClick: () => void }) { return <button type="button" onClick={onClick} className={`rounded-xl border p-4 text-left transition ${selected ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900' : 'border-slate-200 hover:border-slate-400'}`}><span className="flex items-center justify-between font-semibold text-slate-900">{title}<span className={`h-4 w-4 rounded-full border-4 ${selected ? 'border-slate-900 bg-white' : 'border-slate-300'}`} /></span><span className="mt-1 block text-sm text-slate-500">{description}</span></button>; }
