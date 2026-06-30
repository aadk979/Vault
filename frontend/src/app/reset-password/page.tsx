'use client';

import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { Wordmark } from '@/components/Brand';

function Inner() {
  const params = useSearchParams();
  const token = params.get('token') ?? '';
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await api('/auth/reset-password', { auth: false, method: 'POST', body: { token, password } });
      setDone(true);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="center">
        <h1 className="display-sm" style={{ marginBottom: 8 }}>Password updated</h1>
        <Link href="/login" className="btn btn-primary btn-block" style={{ marginTop: 12 }}>Sign in</Link>
      </div>
    );
  }
  return (
    <form onSubmit={submit}>
      <h1 className="display-sm center" style={{ marginBottom: 24 }}>Set a new password</h1>
      <div className="field">
        <label className="label">New password</label>
        <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
        <div className="help">Min 12 characters with an uppercase letter, a digit and a symbol.</div>
      </div>
      {err && <div className="error-text" style={{ marginBottom: 12 }}>{err}</div>}
      <button className="btn btn-primary btn-block" disabled={busy || !token}>{busy ? 'Saving…' : 'Update password'}</button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="center" style={{ marginBottom: 24 }}><Wordmark /></div>
        <Suspense fallback={<div className="spinner" />}><Inner /></Suspense>
      </div>
    </div>
  );
}
