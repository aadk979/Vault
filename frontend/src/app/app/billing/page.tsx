'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { formatBytes, formatDateTime } from '@/lib/format';

const UNIT_BYTES = 5 * 1024 ** 3;
const UNIT_PRICE = 11;

export default function BillingPage() {
  const toast = useToast();
  const [units, setUnits] = useState(1);
  const [payments, setPayments] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);

  async function load() {
    const p = await api<{ payments: any[] }>('/storage/payments');
    setPayments(p.payments);
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function purchase() {
    setBusy(true);
    try {
      const r = await api<any>('/storage/purchase', { method: 'POST', body: { units } });
      window.location.href = r.checkout_url;
    } catch (e: any) {
      toast.show(e.message ?? 'Failed', 'error');
      setBusy(false);
    }
  }

  return (
    <div>
      <h1 className="display-md" style={{ marginBottom: 20 }}>Billing</h1>

      <div className="grid grid-2" style={{ marginBottom: 24 }}>
        <div className="card-dark">
          <span className="badge badge-soft" style={{ background: 'var(--surface-dark-elevated)', color: 'var(--on-dark-soft)' }}>One-time</span>
          <h2 className="title-lg" style={{ color: 'var(--on-dark)', marginTop: 16 }}>Buy storage blocks</h2>
          <div style={{ margin: '8px 0' }}>
            <span className="display-sm" style={{ color: 'var(--on-dark)' }}>S${(units * UNIT_PRICE).toFixed(2)}</span>
            <span style={{ color: 'var(--on-dark-soft)' }}> for {formatBytes(units * UNIT_BYTES)}</span>
          </div>
          <p className="body-sm" style={{ color: 'var(--on-dark-soft)', marginBottom: 16 }}>S${UNIT_PRICE} per 5 GiB block · never expires.</p>
          <div className="row" style={{ gap: 10, marginBottom: 16 }}>
            <button className="icon-btn" onClick={() => setUnits(Math.max(1, units - 1))} style={{ background: 'var(--surface-dark-elevated)', color: 'var(--on-dark)', borderColor: 'transparent' }}>−</button>
            <span className="title-md" style={{ color: 'var(--on-dark)', minWidth: 32, textAlign: 'center' }}>{units}</span>
            <button className="icon-btn" onClick={() => setUnits(units + 1)} style={{ background: 'var(--surface-dark-elevated)', color: 'var(--on-dark)', borderColor: 'transparent' }}>+</button>
            <span className="body-sm" style={{ color: 'var(--on-dark-soft)' }}>block{units > 1 ? 's' : ''}</span>
          </div>
          <button className="btn btn-secondary btn-block" onClick={purchase} disabled={busy}>{busy ? 'Redirecting…' : 'Checkout'}</button>
        </div>

        <div className="card">
          <h3 className="title-md" style={{ marginBottom: 8 }}>How it works</h3>
          <ul className="stack body-sm" style={{ gap: 10, paddingLeft: 18 }}>
            <li>Pay once — no subscription, no recurring charge.</li>
            <li>Storage never expires and never gets reclaimed.</li>
            <li>Buy any quantity of 5 GiB blocks.</li>
            <li>Gift or transfer grants to other users anytime.</li>
          </ul>
        </div>
      </div>

      <div className="card-white" style={{ padding: 0 }}>
        <div style={{ padding: 16 }}><h3 className="title-md">Payment history</h3></div>
        {payments.length === 0 ? (
          <p className="body-sm muted" style={{ padding: 16 }}>No payments yet.</p>
        ) : (
          <table className="table">
            <thead><tr><th>Date</th><th>Units</th><th>Amount</th><th>Granted</th><th>Status</th></tr></thead>
            <tbody>
              {payments.map((p) => (
                <tr key={p.id}>
                  <td>{formatDateTime(p.created_at)}</td>
                  <td>{p.units_purchased}</td>
                  <td>{p.currency} {(p.amount_cents / 100).toFixed(2)}</td>
                  <td>{formatBytes(p.bytes_granted)}</td>
                  <td><span className={`badge ${p.status === 'succeeded' ? 'badge-success' : 'badge-warning'}`}>{p.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
