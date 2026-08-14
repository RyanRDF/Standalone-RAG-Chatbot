import Link from 'next/link';
import ChatWidget from '@/ui/ChatWidget';
import { environmentConfiguration, getPublishedConfiguration } from '@/core/configuration';
import { getEnvironmentProviderStatus } from '@/core/provider-registry';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  let config = environmentConfiguration(); let published = false;
  try { const record = await getPublishedConfiguration(); config = record.configuration; published = record.status === 'published'; } catch { /* Setup can still render while the database starts. */ }
  const { identity, appearance } = config;
  const providerAvailable = getEnvironmentProviderStatus().available;
  return <main className="mx-auto max-w-3xl px-6 py-20">
    <p className="text-sm font-medium" style={{ color: appearance.accentColor }}>Self-hosted knowledge assistant</p>
    <div className="mt-2 flex items-center gap-4">{appearance.logoUrl && <img src={appearance.logoUrl} alt="" className="h-14 w-14 rounded-xl bg-white object-contain" />}<h1 className="text-4xl font-bold text-slate-900">{identity.name}</h1></div>
    <p className="mt-4 max-w-2xl text-lg text-slate-600">{identity.description || `Grounded answers from the published knowledge of ${identity.organization}.`}</p>
    {!published && <div className="mt-7 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><strong>Setup not published.</strong> Sign in to configure the bot and publish its first knowledge source.{!providerAvailable && ' No development environment provider is currently available.'}</div>}
    <div className="mt-10 grid gap-4 sm:grid-cols-3">
      {[['Grounded answers', 'Hybrid semantic and keyword retrieval with validated citations.'], ['Rich sources', 'PDF, scanned PDF, DOCX, TXT, Markdown, tables, links, and images.'], ['Private by default', 'Files, vectors, configuration, and conversations stay on this deployment.']].map(([title, body]) => <section key={title} className="rounded-xl border border-slate-200 bg-white p-5"><h2 className="font-semibold text-slate-900">{title}</h2><p className="mt-2 text-sm text-slate-500">{body}</p></section>)}
    </div>
    <Link href="/admin" className="mt-8 inline-block rounded-lg px-4 py-2 text-sm font-medium text-white hover:brightness-110" style={{ backgroundColor: appearance.accentColor }}>Open dashboard</Link>
    <ChatWidget botName={identity.name} logoUrl={appearance.logoUrl} welcomeMessage={appearance.welcomeMessage} placeholder={appearance.placeholder} suggestions={appearance.suggestions} accentColor={appearance.accentColor} />
  </main>;
}
