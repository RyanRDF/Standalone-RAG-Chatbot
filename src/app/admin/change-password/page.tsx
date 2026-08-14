'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { authClient } from '@/lib/auth-client';

export default function ChangePasswordPage() {
  const router = useRouter();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError('');
    const result = await authClient.changePassword({
      currentPassword,
      newPassword,
      revokeOtherSessions: true,
    });
    if (result.error) {
      setSaving(false);
      setError(result.error.message || 'Could not change the password.');
      return;
    }
    const marked = await fetch('/api/admin/profile/password-changed', { method: 'POST' });
    setSaving(false);
    if (!marked.ok) {
      setError('Password changed, but the dashboard could not update your profile. Sign in again.');
      return;
    }
    router.replace('/admin/configuration');
  }

  return (
    <main className="mx-auto max-w-md px-6 py-20">
      <form onSubmit={submit} className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-2xl font-bold text-slate-900">Choose a new password</h1>
        <p className="mt-2 text-sm text-slate-500">Temporary team credentials must be replaced before dashboard access is granted.</p>
        <input
          type="password"
          value={currentPassword}
          onChange={(event) => setCurrentPassword(event.target.value)}
          placeholder="Temporary password"
          autoComplete="current-password"
          className="mt-6 w-full rounded-lg border border-slate-200 px-4 py-2.5 outline-none focus:border-slate-400"
        />
        <input
          type="password"
          value={newPassword}
          onChange={(event) => setNewPassword(event.target.value)}
          placeholder="New password (12+ characters)"
          autoComplete="new-password"
          className="mt-3 w-full rounded-lg border border-slate-200 px-4 py-2.5 outline-none focus:border-slate-400"
        />
        {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        <button disabled={saving || newPassword.length < 12} className="mt-5 w-full rounded-lg bg-slate-900 px-4 py-2.5 text-white disabled:opacity-40">
          {saving ? 'Updating…' : 'Update password'}
        </button>
      </form>
    </main>
  );
}
