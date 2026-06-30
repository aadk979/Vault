'use client';

import { useState, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Wordmark } from '@/components/Brand';

function Inner() {
  const params = useSearchParams();
  const router = useRouter();
  const { login } = useAuth();
  const [form, setForm] = useState({ user_id: '', recovery_token: '', password: '', new_email: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setForm((f) => ({
      ...f,
      user_id: params.get('user_id') ?? '',
      recovery_token: params.get('recovery_token') ?? '',
    }));
  }, [params]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const res = await api<any>('/auth/reactivate', { auth: false, method: 'POST', body: form });
      await login(res.access_token, res.refresh_token);
      router.push('/app/files');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Reactivation failed');
      setBusy(false);
    }
  }

  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  return (
    <form onSubmit={submit}>
      <h1 className="display-sm center" style={{ marginBottom: 8 }}>Reactivate account</h1>
      <p className="body-sm muted center" style={{ marginBottom: 24 }}>Your old email was pseudonymised on deletion — choose a new one.</p>
      <div className="field"><label className="label">User ID</label><input className="input" value={form.user_id} onChange={set('user_id')} required /></div>
      <div className="field"><label className="label">Recovery token</label><input className="input" value={form.recovery_token} onChange={set('recovery_token')} required /></div>
      <div className="field"><label className="label">Password</label><input className="input" type="password" value={form.password} onChange={set('password')} required /></div>
      <div className="field"><label className="label">New email</label><input className="input" type="email" value={form.new_email} onChange={set('new_email')} required /></div>
      {err && <div className="error-text" style={{ marginBottom: 12 }}>{err}</div>}
      <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Reactivating…' : 'Reactivate'}</button>
    </form>
  );
}

export default function ReactivatePage() {
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="center" style={{ marginBottom: 24 }}><Wordmark /></div>
        <Suspense fallback={<div className="spinner" />}><Inner /></Suspense>
      </div>
    </div>
  );
}
