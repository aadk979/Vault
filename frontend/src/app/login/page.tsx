'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Wordmark } from '@/components/Brand';

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totp, setTotp] = useState('');
  const [challenge, setChallenge] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      const res = await api<any>('/auth/login', {
        auth: false,
        method: 'POST',
        body: { email, password, totp_code: totp || undefined, mfa_challenge_token: challenge || undefined },
      });
      if (res.mfa_required) {
        setChallenge(res.mfa_challenge_token);
        setBusy(false);
        return;
      }
      await login(res.access_token, res.refresh_token);
      router.push('/app/files');
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : 'Login failed');
      setBusy(false);
    }
  }

  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="center" style={{ marginBottom: 24 }}><Wordmark /></div>
        <h1 className="display-sm center" style={{ marginBottom: 8 }}>Welcome back</h1>
        <p className="body-sm muted center" style={{ marginBottom: 24 }}>Sign in to your vault</p>
        <form onSubmit={submit}>
          {!challenge ? (
            <>
              <div className="field">
                <label className="label">Email</label>
                <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />
              </div>
              <div className="field">
                <label className="label">Password</label>
                <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required />
              </div>
            </>
          ) : (
            <div className="field">
              <label className="label">Authentication code</label>
              <input className="input" value={totp} onChange={(e) => setTotp(e.target.value)} placeholder="6-digit code or backup code" autoFocus />
              <div className="help">Enter the code from your authenticator app.</div>
            </div>
          )}
          {err && <div className="error-text" style={{ marginBottom: 12 }}>{err}</div>}
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <div className="row between" style={{ marginTop: 16 }}>
          <Link href="/forgot-password" className="body-sm text-link">Forgot password?</Link>
          <Link href="/register" className="body-sm text-link">Create account</Link>
        </div>
      </div>
    </div>
  );
}
