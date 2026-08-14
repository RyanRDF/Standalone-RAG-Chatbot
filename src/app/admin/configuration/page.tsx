'use client';

import { useCallback, useEffect, useState } from 'react';
import AdminShell, { ErrorNote } from '@/ui/admin/AdminShell';
import type { BotConfiguration, BotConfigurationRecord } from '@/core/configuration';

export default function ConfigurationPage() {
  const [config, setConfig] = useState<BotConfiguration | null>(null);
  const [versions, setVersions] = useState<BotConfigurationRecord[]>([]);
  const [draftVersion, setDraftVersion] = useState(0);
  const [publishedVersion, setPublishedVersion] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const response = await fetch('/api/admin/configuration');
    const data = await response.json();
    if (!response.ok) {
      setError(data.error ?? 'Could not load configuration.');
      return;
    }
    setConfig(data.draft.configuration);
    setDraftVersion(data.draft.version);
    setPublishedVersion(data.published.version);
    setVersions(data.versions);
  }, []);

  useEffect(() => void load(), [load]);

  async function save() {
    if (!config) return;
    setSaving(true);
    setError(null);
    const response = await fetch('/api/admin/configuration', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(config),
    });
    const data = await response.json();
    setSaving(false);
    if (!response.ok) {
      setError(typeof data.error === 'string' ? data.error : JSON.stringify(data.error));
      return;
    }
    setNotice('Draft saved. The public bot is unchanged until you publish.');
    await load();
  }

  async function action(actionName: 'publish' | 'rollback', version?: number) {
    setSaving(true);
    setError(null);
    const response = await fetch('/api/admin/configuration', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: actionName, version }),
    });
    const data = await response.json();
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? 'Configuration action failed.');
      return;
    }
    setNotice(actionName === 'publish' ? 'Configuration published.' : `Version ${version} copied into a new draft.`);
    await load();
  }

  if (!config) {
    return <AdminShell title="Bot configuration"><p className="text-sm text-slate-500">Loading configuration…</p></AdminShell>;
  }

  const update = <K extends keyof BotConfiguration>(section: K, value: BotConfiguration[K]) =>
    setConfig((current) => (current ? { ...current, [section]: value } : current));

  return (
    <AdminShell
      title="Bot configuration"
      description={`Draft v${draftVersion} · Published v${publishedVersion || 'none'}`}
      actions={
        <>
          <button onClick={save} disabled={saving} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium">Save draft</button>
          <button onClick={() => action('publish')} disabled={saving} className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white">Publish</button>
        </>
      }
    >
      <ErrorNote message={error} />
      {notice && <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">{notice}</div>}

      <div className="grid gap-5 xl:grid-cols-2">
        <Section title="Identity & purpose" description="Who the assistant represents and who it serves.">
          <Field label="Bot name" value={config.identity.name} onChange={(name) => update('identity', { ...config.identity, name })} />
          <Field label="Organization" value={config.identity.organization} onChange={(organization) => update('identity', { ...config.identity, organization })} />
          <Area label="Description" value={config.identity.description} onChange={(description) => update('identity', { ...config.identity, description })} />
          <Area label="Purpose" value={config.identity.purpose} onChange={(purpose) => update('identity', { ...config.identity, purpose })} />
          <Area label="Audience" value={config.identity.audience} onChange={(audience) => update('identity', { ...config.identity, audience })} />
          <Field label="Contact fallback" value={config.identity.contact} onChange={(contact) => update('identity', { ...config.identity, contact })} />
          <Field label="Timezone" value={config.identity.timezone} onChange={(timezone) => update('identity', { ...config.identity, timezone })} />
          <Select label="Default language" value={config.identity.defaultLocale} options={[['en', 'English'], ['id', 'Indonesian']]} onChange={(defaultLocale) => update('identity', { ...config.identity, defaultLocale: defaultLocale as 'id' | 'en' })} />
        </Section>

        <Section title="Behavior" description="Guided preferences inside the fixed security envelope.">
          <Field label="Tone" value={config.behavior.tone} onChange={(tone) => update('behavior', { ...config.behavior, tone })} />
          <Select label="Response length" value={config.behavior.responseLength} options={[['short', 'Short'], ['balanced', 'Balanced'], ['detailed', 'Detailed']]} onChange={(responseLength) => update('behavior', { ...config.behavior, responseLength: responseLength as 'short' | 'balanced' | 'detailed' })} />
          <Area label="Greeting" value={config.behavior.greeting} onChange={(greeting) => update('behavior', { ...config.behavior, greeting })} />
          <Area label="No-answer message" value={config.behavior.noAnswerMessage} onChange={(noAnswerMessage) => update('behavior', { ...config.behavior, noAnswerMessage })} />
          <Area label="Out-of-scope message" value={config.behavior.outOfScopeMessage} onChange={(outOfScopeMessage) => update('behavior', { ...config.behavior, outOfScopeMessage })} />
          <Area label="Advanced instructions" rows={7} value={config.behavior.advancedInstructions} onChange={(advancedInstructions) => update('behavior', { ...config.behavior, advancedInstructions })} />
          <div className="flex gap-5"><Check label="English" checked={config.behavior.supportedLocales.includes('en')} onChange={(enabled) => update('behavior', { ...config.behavior, supportedLocales: toggleLocale(config.behavior.supportedLocales, 'en', enabled) })} /><Check label="Indonesian" checked={config.behavior.supportedLocales.includes('id')} onChange={(enabled) => update('behavior', { ...config.behavior, supportedLocales: toggleLocale(config.behavior.supportedLocales, 'id', enabled) })} /></div>
        </Section>

        <Section title="Appearance" description="Public widget copy and rich-response controls.">
          <Field label="Logo URL (optional)" value={config.appearance.logoUrl} onChange={(logoUrl) => update('appearance', { ...config.appearance, logoUrl })} />
          <Field label="Accent color" type="color" value={config.appearance.accentColor} onChange={(accentColor) => update('appearance', { ...config.appearance, accentColor })} />
          <Area label="Welcome message" value={config.appearance.welcomeMessage} onChange={(welcomeMessage) => update('appearance', { ...config.appearance, welcomeMessage })} />
          <Field label="Input placeholder" value={config.appearance.placeholder} onChange={(placeholder) => update('appearance', { ...config.appearance, placeholder })} />
          <Area label="Suggested questions (one per line)" value={config.appearance.suggestions.join('\n')} onChange={(value) => update('appearance', { ...config.appearance, suggestions: value.split('\n').map((item) => item.trim()).filter(Boolean).slice(0, 8) })} />
          <Check label="Show citations" checked={config.appearance.showCitations} onChange={(showCitations) => update('appearance', { ...config.appearance, showCitations })} />
          <Check label="Show source media" checked={config.appearance.showMedia} onChange={(showMedia) => update('appearance', { ...config.appearance, showMedia })} />
        </Section>

        <Section title="Retrieval & retention" description="Safe defaults for hybrid search and anonymous conversations.">
          <NumberField label="Semantic weight" value={config.retrieval.semanticWeight} step={0.05} onChange={(semanticWeight) => update('retrieval', { ...config.retrieval, semanticWeight })} />
          <NumberField label="Keyword weight" value={config.retrieval.keywordWeight} step={0.05} onChange={(keywordWeight) => update('retrieval', { ...config.retrieval, keywordWeight })} />
          <NumberField label="RRF k" value={config.retrieval.rrfK} onChange={(rrfK) => update('retrieval', { ...config.retrieval, rrfK })} />
          <NumberField label="Candidates per retriever" value={config.retrieval.candidateLimit} onChange={(candidateLimit) => update('retrieval', { ...config.retrieval, candidateLimit })} />
          <NumberField label="Minimum semantic similarity" value={config.retrieval.minSemanticSimilarity} step={0.05} onChange={(minSemanticSimilarity) => update('retrieval', { ...config.retrieval, minSemanticSimilarity })} />
          <NumberField label="Maximum evidence blocks" value={config.retrieval.maxEvidence} onChange={(maxEvidence) => update('retrieval', { ...config.retrieval, maxEvidence })} />
          <NumberField label="Maximum chunks per source" value={config.retrieval.maxChunksPerSource} onChange={(maxChunksPerSource) => update('retrieval', { ...config.retrieval, maxChunksPerSource })} />
          <NumberField label="Evidence token budget" value={config.retrieval.evidenceTokenBudget} onChange={(evidenceTokenBudget) => update('retrieval', { ...config.retrieval, evidenceTokenBudget })} />
          <NumberField label="Conversation retention days (0–30)" value={config.conversation.retentionDays} onChange={(retentionDays) => update('conversation', { ...config.conversation, retentionDays })} />
          <NumberField label="History pairs" value={config.conversation.maxHistoryPairs} onChange={(maxHistoryPairs) => update('conversation', { ...config.conversation, maxHistoryPairs })} />
          <Check label="Exact response cache" checked={config.features.exactCacheEnabled} onChange={(exactCacheEnabled) => update('features', { ...config.features, exactCacheEnabled })} />
          <NumberField label="Exact cache TTL (hours)" value={config.features.exactCacheTtlHours} onChange={(exactCacheTtlHours) => update('features', { ...config.features, exactCacheTtlHours })} />
          <Check label="Describe uncaptioned document images" checked={config.features.describeUncaptionedImages} onChange={(describeUncaptionedImages) => update('features', { ...config.features, describeUncaptionedImages })} />
        </Section>
      </div>

      <Section title="Version history" description="Rollback copies a previous version into the editable draft.">
        <div className="divide-y divide-slate-100">
          {versions.map((version) => (
            <div key={version.id} className="flex items-center justify-between py-2 text-sm">
              <span>Version {version.version} · {version.status} · {version.publishedAt ? new Date(version.publishedAt).toLocaleString() : 'not published'}</span>
              {version.status !== 'draft' && <button onClick={() => action('rollback', version.version)} className="text-blue-600 hover:underline">Copy to draft</button>}
            </div>
          ))}
        </div>
      </Section>
    </AdminShell>
  );
}

function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return <section className="mb-5 rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-900">{title}</h2><p className="mb-4 mt-1 text-xs text-slate-500">{description}</p><div className="space-y-3">{children}</div></section>;
}
function Field({ label, value, onChange, type = 'text' }: { label: string; value: string; onChange: (value: string) => void; type?: string }) {
  return <label className="block text-sm text-slate-700">{label}<input type={type} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-slate-400" /></label>;
}
function Area({ label, value, onChange, rows = 3 }: { label: string; value: string; onChange: (value: string) => void; rows?: number }) {
  return <label className="block text-sm text-slate-700">{label}<textarea rows={rows} value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 outline-none focus:border-slate-400" /></label>;
}
function Select({ label, value, options, onChange }: { label: string; value: string; options: string[][]; onChange: (value: string) => void }) {
  return <label className="block text-sm text-slate-700">{label}<select value={value} onChange={(event) => onChange(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2">{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>;
}
function NumberField({ label, value, onChange, step = 1 }: { label: string; value: number; onChange: (value: number) => void; step?: number }) {
  return <label className="block text-sm text-slate-700">{label}<input type="number" step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2" /></label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />{label}</label>;
}

function toggleLocale(current: Array<'id' | 'en'>, locale: 'id' | 'en', enabled: boolean): Array<'id' | 'en'> {
  if (enabled) return current.includes(locale) ? current : [...current, locale];
  return current.length === 1 ? current : current.filter(item => item !== locale);
}
