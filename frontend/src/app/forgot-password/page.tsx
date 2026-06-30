'use client';

import { useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { Wordmark } from '@/components/Brand';

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api('/auth/forgot-password', { auth: false, method: 'POST', body: { email } });
    } finally {
      setSent(true);
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="center" style={{ marginBottom: 24 }}><Wordmark /></div>
        {sent ? (
          <div className="center">
            <h1 className="display-sm" style={{ marginBottom: 8 }}>Check your inbox</h1>
            <p className="body-sm muted">If an account exists for {email}, a reset link is on its way (printed to the backend console in dev).</p>
            <Link href="/login" className="btn btn-primary btn-block" style={{ marginTop: 20 }}>Back to sign in</Link>
          </div>
        ) : (
          <form onSubmit={submit}>
            <h1 className="display-sm center" style={{ marginBottom: 24 }}>Reset password</h1>
            <div className="field">
              <label className="label">Email</label>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
            </div>
            <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
            <p className="body-sm center" style={{ marginTop: 16 }}><Link href="/login" className="text-link">Back to sign in</Link></p>
          </form>
        )}
      </div>
    </div>
  );
}
