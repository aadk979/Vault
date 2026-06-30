'use client';

import { useEffect, useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { Wordmark } from '@/components/Brand';
import { CheckCircle2, AlertTriangle } from 'lucide-react';

function Inner() {
  const params = useSearchParams();
  const [state, setState] = useState<'loading' | 'ok' | 'err'>('loading');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const token = params.get('token');
    if (!token) {
      setState('err');
      setMsg('Missing token');
      return;
    }
    api('/auth/verify-email', { auth: false, query: { token } })
      .then(() => setState('ok'))
      .catch((e) => {
        setState('err');
        setMsg(e instanceof ApiError ? e.message : 'Verification failed');
      });
  }, [params]);

  return (
    <div className="center">
      {state === 'loading' && <div className="spinner" style={{ margin: '0 auto' }} />}
      {state === 'ok' && (
        <>
          <CheckCircle2 size={40} strokeWidth={1.5} style={{ color: 'var(--success)' }} />
          <h1 className="display-sm" style={{ margin: '12px 0 8px' }}>Email verified</h1>
          <Link href="/login" className="btn btn-primary btn-block" style={{ marginTop: 12 }}>Sign in</Link>
        </>
      )}
      {state === 'err' && (
        <>
          <AlertTriangle size={40} strokeWidth={1.5} style={{ color: 'var(--warning)' }} />
          <h1 className="display-sm" style={{ margin: '12px 0 8px' }}>Couldn’t verify</h1>
          <p className="body-sm muted">{msg}</p>
        </>
      )}
    </div>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="auth-wrap">
      <div className="auth-card">
        <div className="center" style={{ marginBottom: 24 }}><Wordmark /></div>
        <Suspense fallback={<div className="spinner" />}><Inner /></Suspense>
      </div>
    </div>
  );
}
