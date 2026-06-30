'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { formatBytes, formatDate } from '@/lib/format';

export default function StoragePage() {
  const toast = useToast();
  const [summary, setSummary] = useState<any>(null);
  const [grants, setGrants] = useState<any[]>([]);
  const [referrals, setReferrals] = useState<any>(null);
  const [gift, setGift] = useState({ grant_id: '', to_email: '' });

  async function load() {
    const [s, g, r] = await Promise.all([
      api('/storage/summary'),
      api<{ grants: any[] }>('/storage/grants'),
      api('/referrals'),
    ]);
    setSummary(s);
    setGrants(g.grants);
    setReferrals(r);
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function doGift(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/storage/gift', { method: 'POST', body: { grant_id: gift.grant_id, to_email: gift.to_email, transfer_type: 'gift' } });
      toast.show('Storage gifted', 'success');
      setGift({ grant_id: '', to_email: '' });
      await load();
    } catch (e: any) {
      toast.show(e.message ?? 'Failed', 'error');
    }
  }

  const pct = summary?.quota_bytes ? (summary.used_bytes / summary.quota_bytes) * 100 : 0;

  return (
    <div>
      <h1 className="display-md" style={{ marginBottom: 20 }}>Storage</h1>

      <div className="card-white" style={{ marginBottom: 20 }}>
        <div className="row between"><span className="title-md">Quota usage</span><Link href="/app/billing" className="btn btn-primary btn-sm">Buy more</Link></div>
        <div className="progress" style={{ margin: '14px 0' }}><span style={{ width: `${pct}%` }} /></div>
        <div className="row between">
          <span className="body-sm">{formatBytes(summary?.used_bytes)} used</span>
          <span className="body-sm muted">{formatBytes(summary?.available_bytes)} free of {formatBytes(summary?.quota_bytes)}</span>
        </div>
      </div>

      <div className="grid grid-2" style={{ marginBottom: 20 }}>
        <div className="card-white">
          <h3 className="title-md" style={{ marginBottom: 8 }}>Referrals</h3>
          <p className="body-sm muted">Both you and your friend get {formatBytes(referrals?.bonus_bytes)} when they sign up.</p>
          <div className="mono" style={{ marginTop: 12, wordBreak: 'break-all' }}>{referrals?.referral_url}</div>
          <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => { navigator.clipboard.writeText(referrals?.referral_url ?? ''); toast.show('Copied', 'success'); }}>Copy referral link</button>
          <p className="caption muted" style={{ marginTop: 10 }}>{referrals?.total_referred ?? 0} referred so far.</p>
        </div>

        <div className="card-white">
          <h3 className="title-md" style={{ marginBottom: 8 }}>Gift storage</h3>
          <p className="body-sm muted" style={{ marginBottom: 12 }}>Transfer one of your grants to another user.</p>
          <form onSubmit={doGift}>
            <select className="select" style={{ marginBottom: 10 }} value={gift.grant_id} onChange={(e) => setGift({ ...gift, grant_id: e.target.value })} required>
              <option value="">Select a grant…</option>
              {grants.filter((g) => !g.revoked_at && g.grant_type !== 'free_tier').map((g) => (
                <option key={g.id} value={g.id}>{g.grant_type} · {formatBytes(g.bytes)}</option>
              ))}
            </select>
            <input className="input" placeholder="friend@example.com" type="email" value={gift.to_email} onChange={(e) => setGift({ ...gift, to_email: e.target.value })} required style={{ marginBottom: 10 }} />
            <button className="btn btn-primary btn-block">Gift grant</button>
          </form>
        </div>
      </div>

      <div className="card-white" style={{ padding: 0 }}>
        <div style={{ padding: 16 }}><h3 className="title-md">Grants</h3></div>
        <table className="table">
          <thead><tr><th>Type</th><th>Size</th><th>Granted</th><th>Status</th></tr></thead>
          <tbody>
            {grants.map((g) => (
              <tr key={g.id}>
                <td>{g.grant_type}</td>
                <td>{formatBytes(g.bytes)}</td>
                <td>{formatDate(g.created_at)}</td>
                <td>{g.revoked_at ? <span className="badge badge-soft">revoked</span> : <span className="badge badge-success">active</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
