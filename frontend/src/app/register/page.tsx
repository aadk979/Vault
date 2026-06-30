'use client';

import { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { Wordmark } from '@/components/Brand';
import { MailCheck } from 'lucide-react';

function RegisterInner() {
  const params = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [ref, setRef] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const r = params.get('ref');
    if (r) setRef(r);
  }, [params]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      await api('/auth/register', {
        auth: false,
        method: 'POST',
        body: { email, password, display_name: name || undefined, referral_code: ref || undefined },
      });
      setDone(true);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Registration failed');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="auth-card center">
        <MailCheck size={40} strokeWidth={1.5} style={{ color: 'var(--success)' }} />
        <h1 className="display-sm" style={{ margin: '12px 0 8px' }}>Check your email</h1>
        <p className="body-sm muted">We sent a verification link to <b>{email}</b>. In local dev, the link is printed to the backend console.</p>
        <Link href="/login" className="btn btn-primary btn-block" style={{ marginTop: 20 }}>Go to sign in</Link>
      </div>
    );
  }

  return (
    <div className="auth-card">
      <div className="center" style={{ marginBottom: 24 }}><Wordmark /></div>
      <h1 className="display-sm center" style={{ marginBottom: 8 }}>Create your vault</h1>
      <p className="body-sm muted center" style={{ marginBottom: 24 }}>1 GiB free, forever</p>
      <form onSubmit={submit}>
        <div className="field">
          <label className="label">Display name</label>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Optional" />
        </div>
        <div className="field">
          <label className="label">Email</label>
          <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </div>
        <div className="field">
          <label className="label">Password</label>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          <div className="help">Min 12 characters with an uppercase letter, a digit and a symbol.</div>
        </div>
        {ref && (
          <div className="field">
            <label className="label">Referral code</label>
            <input className="input" value={ref} onChange={(e) => setRef(e.target.value)} />
            <div className="help">You and your referrer each get 5 GiB.</div>
          </div>
        )}
        {err && <div className="error-text" style={{ marginBottom: 12 }}>{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating…' : 'Create account'}</button>
      </form>
      <p className="body-sm center" style={{ marginTop: 16 }}>
        Already have an account? <Link href="/login" className="text-link">Sign in</Link>
      </p>
    </div>
  );
}

export default function RegisterPage() {
  return (
    <div className="auth-wrap">
      <Suspense fallback={<div className="spinner" />}>
        <RegisterInner />
      </Suspense>
    </div>
  );
}
