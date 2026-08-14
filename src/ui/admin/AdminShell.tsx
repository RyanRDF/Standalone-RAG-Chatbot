'use client';

/**
 * Chrome shared by every dashboard page: the session check, the sidebar, and
 * the page header.
 *
 * The session check here is a convenience, not the security boundary — it saves
 * a signed-out visitor from staring at an empty page. Authorisation is enforced
 * server-side by `requireAdmin` in each route handler.
 */

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import Link from 'next/link';
import { authClient } from '@/lib/auth-client';

const NAV_ITEMS = [
  { href: '/admin/configuration', label: 'Bot configuration' },
  { href: '/admin/knowledge', label: 'Knowledge sources' },
  { href: '/admin/providers', label: 'AI providers' },
  { href: '/admin/clients', label: 'API clients' },
  { href: '/admin/team', label: 'Team' },
  { href: '/admin/unanswered', label: 'Unanswered' },
  { href: '/admin/conversations', label: 'Conversations & feedback' },
  { href: '/admin/jobs', label: 'Jobs & usage' },
  { href: '/admin/evaluations', label: 'Evaluation playground' },
];

export default function AdminShell({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  /** Buttons rendered on the right of the header. */
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    fetch('/api/admin/session')
      .then((response) => response.json())
      .then((data) => {
        if (data.authenticated && data.user?.mustChangePassword) {
          router.replace('/admin/change-password');
        } else if (data.authenticated) setChecked(true);
        else if (!data.configured) router.replace('/setup');
        else router.replace('/admin/login');
      })
      .catch(() => router.replace('/admin/login'));
  }, [router]);

  async function signOut() {
    await authClient.signOut();
    router.replace('/admin/login');
  }

  if (!checked) {
    return <div className="p-10 text-sm text-slate-400">Checking your session...</div>;
  }

  return (
    <div className="flex min-h-screen">
      <aside className="flex w-56 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-5 py-4">
          <p className="text-sm font-semibold text-slate-900">Chatbot dashboard</p>
          <Link href="/" className="text-xs text-slate-400 hover:text-slate-600">
            View the site
          </Link>
        </div>

        <nav className="flex-1 space-y-1 p-3">
          {NAV_ITEMS.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`block rounded-lg px-3 py-2 text-sm transition ${
                pathname === item.href
                  ? 'bg-slate-900 font-medium text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <button
          type="button"
          onClick={signOut}
          className="m-3 rounded-lg px-3 py-2 text-left text-sm text-slate-500 transition hover:bg-slate-100"
        >
          Sign out
        </button>
      </aside>

      <main className="flex-1 overflow-auto p-8">
        <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
            {description && <p className="mt-1 text-sm text-slate-500">{description}</p>}
          </div>
          {actions && <div className="flex gap-2">{actions}</div>}
        </header>

        {children}
      </main>
    </div>
  );
}

/** Small labelled number, used across the dashboard pages. */
export function StatCard({
  label,
  value,
  hint,
}: {
  label: string;
  value: number | string;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <p className="text-xs uppercase tracking-wide text-slate-400">{label}</p>
      <p className="mt-1 text-2xl font-semibold text-slate-900">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

/** Red error strip. Renders nothing when `message` is empty. */
export function ErrorNote({ message }: { message: string | null }) {
  if (!message) return null;

  return (
    <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
      {message}
    </div>
  );
}
