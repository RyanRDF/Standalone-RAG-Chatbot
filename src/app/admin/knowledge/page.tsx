'use client';

import { useCallback, useEffect, useState } from 'react';
import AdminShell, { ErrorNote } from '@/ui/admin/AdminShell';

type Visibility = 'answer_only' | 'preview' | 'download';
interface Source {
  id: string; kind: 'manual' | 'file'; title: string; category: string | null;
  visibility: Visibility; status: string; originalFileName: string | null;
  chunkCount: number; assetCount: number; jobStatus: string | null;
  jobProgress: number | null; jobError: string | null; updatedAt: string;
}
interface Review { source:{id:string;title:string;status:string;parser_metadata:Record<string,unknown>}; chunks:Array<{id:string;ordinal:number;heading:string|null;content:string;page_start:number|null;page_end:number|null;token_count:number;metadata:{boundingBoxes?:unknown[]}}> ; assets:Array<{id:string;kind:'image'|'document'|'link';mime_type:string|null;title:string|null;caption:string|null;page:number|null;external_url:string|null;approved:boolean}> }

export default function KnowledgePage() {
  const [sources, setSources] = useState<Source[]>([]);
  const [mode, setMode] = useState<'file' | 'manual'>('file');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [content, setContent] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [visibility, setVisibility] = useState<Visibility>('preview');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);

  const load = useCallback(async () => {
    const response = await fetch('/api/admin/sources');
    const data = await response.json();
    if (response.ok) setSources(data.sources); else setError(data.error ?? 'Could not load sources.');
  }, []);
  useEffect(() => { void load(); const timer = setInterval(load, 5000); return () => clearInterval(timer); }, [load]);

  async function create() {
    setBusy(true); setError(null);
    try {
      let response: Response;
      if (mode === 'file') {
        if (!file) throw new Error('Choose a PDF, DOCX, TXT, or Markdown file.');
        const form = new FormData(); form.set('file', file); form.set('title', title); form.set('category', category); form.set('visibility', visibility);
        response = await fetch('/api/admin/sources', { method: 'POST', body: form });
      } else {
        response = await fetch('/api/admin/sources', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'manual', title, category, content, visibility }) });
      }
      const data = await response.json();
      if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : 'Could not create source.');
      setTitle(''); setCategory(''); setContent(''); setFile(null); await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create source.'); }
    finally { setBusy(false); }
  }

  async function act(source: Source, action: 'publish' | 'archive') {
    if (action === 'archive' && !confirm(`Archive “${source.title}”?`)) return;
    const response = await fetch(action === 'publish' ? '/api/admin/sources' : `/api/admin/sources?id=${source.id}`, {
      method: action === 'publish' ? 'PATCH' : 'DELETE',
      headers: action === 'publish' ? { 'Content-Type': 'application/json' } : undefined,
      body: action === 'publish' ? JSON.stringify({ id: source.id, action }) : undefined,
    });
    const data = await response.json();
    if (!response.ok) setError(data.error ?? `Could not ${action} source.`); else await load();
  }
  async function openReview(id:string) { const response=await fetch(`/api/admin/sources?id=${id}`); const data=await response.json(); if(response.ok)setReview(data);else setError(data.error); }
  async function approveAsset(assetId:string,approved:boolean){const response=await fetch('/api/admin/sources',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'asset_approval',assetId,approved})});const data=await response.json();if(!response.ok)setError(data.error);else if(review)await openReview(review.source.id)}

  return <AdminShell title="Knowledge sources" description="Upload, inspect processing results, then publish. The current published generation stays live if processing fails.">
    <ErrorNote message={error} />
    <section className="mb-6 rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-4 flex gap-2">
        {(['file', 'manual'] as const).map(value => <button key={value} onClick={() => setMode(value)} className={`rounded-lg px-3 py-2 text-sm ${mode === value ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600'}`}>{value === 'file' ? 'Upload document' : 'Manual text'}</button>)}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <input value={title} onChange={e => setTitle(e.target.value)} placeholder="Title (defaults to filename)" className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        <input value={category} onChange={e => setCategory(e.target.value)} placeholder="Category (optional)" className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />
        <select value={visibility} onChange={e => setVisibility(e.target.value as Visibility)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
          <option value="answer_only">Answer only — hide source identity and assets</option><option value="preview">Preview — citations and approved media</option><option value="download">Download — preview plus original file</option>
        </select>
        {mode === 'file' && <input type="file" accept=".pdf,.docx,.txt,.md,text/plain,text/markdown,application/pdf" onChange={e => setFile(e.target.files?.[0] ?? null)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm" />}
      </div>
      {mode === 'manual' && <textarea value={content} onChange={e => setContent(e.target.value)} rows={7} placeholder="Published source content" className="mt-3 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />}
      <button onClick={create} disabled={busy || (mode === 'file' ? !file : !title.trim() || !content.trim())} className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-40">{busy ? 'Queuing…' : 'Add to processing queue'}</button>
      <p className="mt-2 text-xs text-slate-400">Maximum 50 MB. Files are private and stored outside the public web directory.</p>
    </section>
    <div className="space-y-3">
      {sources.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 p-10 text-center text-sm text-slate-400">No sources yet.</p>}
      {sources.map(source => <article key={source.id} className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div>
          <div className="flex flex-wrap items-center gap-2"><h2 className="font-medium text-slate-900">{source.title}</h2><Badge>{source.kind}</Badge><Badge>{source.visibility}</Badge><Badge>{source.status}</Badge></div>
          <p className="mt-1 text-xs text-slate-500">{source.originalFileName ?? source.category ?? 'Manual source'} · {source.chunkCount} chunks · {source.assetCount} assets · updated {new Date(source.updatedAt).toLocaleString()}</p>
          {source.jobStatus && <p className="mt-2 text-sm text-slate-600">Job: {source.jobStatus} ({source.jobProgress ?? 0}%)</p>}
          {source.jobError && <p className="mt-1 text-sm text-red-600">{source.jobError}</p>}
        </div><div className="flex gap-2">
          <button onClick={() => openReview(source.id)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-600">Review</button>
          {source.status === 'ready' && <button onClick={() => act(source, 'publish')} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm text-white">Publish</button>}
          <button onClick={() => act(source, 'archive')} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-600">Archive</button>
        </div></div>
      </article>)}
    </div>
    {review&&<div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/50 p-4 md:p-10" onClick={()=>setReview(null)}><section className="mx-auto max-w-5xl rounded-2xl bg-white p-6 shadow-2xl" onClick={e=>e.stopPropagation()}>
      <div className="flex justify-between gap-4"><div><h2 className="text-xl font-bold">Review: {review.source.title}</h2><p className="mt-1 text-sm text-slate-500">Parser metadata: {JSON.stringify(review.source.parser_metadata)}</p></div><button onClick={()=>setReview(null)} className="text-sm text-slate-500">Close</button></div>
      <h3 className="mt-6 font-semibold">Extracted assets</h3><p className="mt-1 text-xs text-slate-500">Images and links are hidden from visitors until explicitly approved here.</p><div className="mt-3 grid gap-3 sm:grid-cols-2 md:grid-cols-3">{review.assets.map(asset=>asset.kind==='image'?<figure key={asset.id} className="overflow-hidden rounded-lg border border-slate-200"><img src={`/api/admin/assets/${asset.id}`} alt={asset.caption??asset.title??'Extracted figure'} className="h-40 w-full bg-slate-50 object-contain"/><figcaption className="p-2 text-xs text-slate-500">{asset.caption??asset.title??'Extracted image'}{asset.page?` · page ${asset.page}`:''}<button onClick={()=>approveAsset(asset.id,!asset.approved)} className={`mt-2 block font-medium ${asset.approved?'text-red-600':'text-emerald-600'}`}>{asset.approved?'Hide from visitors':'Approve for visitors'}</button></figcaption></figure>:<div key={asset.id} className="rounded-lg border border-slate-200 p-3 text-sm"><strong>{asset.kind}</strong><p className="break-all text-xs text-slate-500">{asset.title??asset.external_url??'Document'}</p>{asset.kind==='link'&&<button onClick={()=>approveAsset(asset.id,!asset.approved)} className={`mt-2 text-xs font-medium ${asset.approved?'text-red-600':'text-emerald-600'}`}>{asset.approved?'Hide from visitors':'Approve link'}</button>}</div>)}</div>
      <h3 className="mt-7 font-semibold">Extracted searchable text</h3><div className="mt-3 space-y-3">{review.chunks.map(chunk=><article key={chunk.id} className="rounded-lg border border-slate-200 p-4"><div className="mb-2 flex flex-wrap gap-2 text-xs text-slate-400"><span>S{chunk.ordinal+1}</span>{chunk.heading&&<strong className="text-slate-600">{chunk.heading}</strong>}{chunk.page_start&&<span>page {chunk.page_start}{chunk.page_end&&chunk.page_end!==chunk.page_start?`–${chunk.page_end}`:''}</span>}<span>{chunk.token_count} tokens</span>{chunk.metadata?.boundingBoxes?.length?<span>{chunk.metadata.boundingBoxes.length} bounding boxes</span>:null}</div><p className="whitespace-pre-wrap text-sm text-slate-700">{chunk.content}</p></article>)}</div>
    </section></div>}
  </AdminShell>;
}

function Badge({ children }: { children: React.ReactNode }) { return <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{children}</span>; }
