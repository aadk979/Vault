'use client';

import { useState, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';

function Inner() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const session = params.get('session') ?? '';
  const [busy, setBusy] = useState(false);

  async function pay() {
    setBusy(true);
    try {
      await api('/storage/purchase/mock-complete', { method: 'POST', body: { session_id: session } });
      toast.show('Payment complete — storage added', 'success');
      router.push('/app/billing?status=success');
    } catch (e: any) {
      toast.show(e.message ?? 'Failed', 'error');
      setBusy(false);
    }
  }

  return (
    <div className="auth-card">
      <span className="badge badge-warning">Mock checkout (dev)</span>
      <h1 className="display-sm" style={{ margin: '16px 0 8px' }}>Confirm your purchase</h1>
      <p className="body-sm muted" style={{ marginBottom: 20 }}>
        Stripe is not configured, so this simulates <span className="mono">checkout.session.completed</span>. Session <span className="mono">{session.slice(0, 18)}…</span>
      </p>
      <button className="btn btn-primary btn-block" onClick={pay} disabled={busy}>{busy ? 'Processing…' : 'Pay now'}</button>
      <button className="btn btn-ghost btn-block" style={{ marginTop: 8 }} onClick={() => router.push('/app/billing')}>Cancel</button>
    </div>
  );
}

export default function MockCheckoutPage() {
  return (
    <div className="auth-wrap">
      <Suspense fallback={<div className="spinner" />}><Inner /></Suspense>
    </div>
  );
}
