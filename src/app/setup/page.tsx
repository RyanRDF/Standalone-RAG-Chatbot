'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

export default function SetupPage() {
  const router = useRouter();
  const [required, setRequired] = useState<boolean | null>(null);
  const [form, setForm] = useState({ name: '', email: '', password: '', setupToken: '' });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch('/api/setup')
      .then((response) => response.json())
      .then((data) => setRequired(data.required === true))
      .catch(() => setError('Could not reach the setup service.'));
  }, []);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    const response = await fetch('/api/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    const data = await response.json().catch(() => ({}));
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? 'Setup failed.');
      return;
    }
    router.replace('/admin/login');
  }

  if (required === null) return <div className="p-10 text-sm text-slate-500">Checking setup…</div>;
  if (!required) {
    return (
      <main className="mx-auto max-w-lg px-6 py-20">
        <h1 className="text-2xl font-bold">Setup is complete</h1>
        <button className="mt-6 rounded-lg bg-slate-900 px-4 py-2 text-white" onClick={() => router.push('/admin/login')}>
          Go to sign in
        </button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-lg px-6 py-16">
      <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <p className="text-sm font-medium text-blue-600">First-run setup</p>
        <h1 className="mt-1 text-2xl font-bold text-slate-900">Create the owner account</h1>
        <p className="mt-2 text-sm text-slate-500">Use the SETUP_TOKEN from the server environment. Public registration stays disabled.</p>
        <div className="mt-6 space-y-4">
          <Field label="Name" value={form.name} onChange={(name) => setForm({ ...form, name })} autoComplete="name" />
          <Field label="Email" value={form.email} onChange={(email) => setForm({ ...form, email })} type="email" autoComplete="email" />
          <Field label="Password (12+ characters)" value={form.password} onChange={(password) => setForm({ ...form, password })} type="password" autoComplete="new-password" />
          <Field label="Setup token" value={form.setupToken} onChange={(setupToken) => setForm({ ...form, setupToken })} type="password" autoComplete="off" />
        </div>
        {error && <p className="mt-4 text-sm text-red-600">{error}</p>}
        <button disabled={saving} className="mt-6 w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">
          {saving ? 'Creating owner…' : 'Complete setup'}
        </button>
      </form>
    </main>
  );
}

function Field(props: { label: string; value: string; onChange: (value: string) => void; type?: string; autoComplete?: string }) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {props.label}
      <input
        type={props.type ?? 'text'}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        autoComplete={props.autoComplete}
        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3.5 py-2.5 outline-none focus:border-slate-400"
      />
    </label>
  );
}
