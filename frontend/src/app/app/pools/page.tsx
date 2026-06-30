'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { Modal } from '@/components/Modal';
import { formatBytes } from '@/lib/format';
import { Users } from 'lucide-react';

export default function PoolsPage() {
  const toast = useToast();
  const [pools, setPools] = useState<any[]>([]);
  const [name, setName] = useState('');
  const [manage, setManage] = useState<any>(null);

  async function load() {
    const r = await api<{ pools: any[] }>('/pools');
    setPools(r.pools);
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api('/pools', { method: 'POST', body: { name } });
      setName('');
      toast.show('Pool created', 'success');
      await load();
    } catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
  }

  async function accept(id: string) {
    try { await api(`/pools/${id}/members/accept`, { method: 'POST', body: {} }); toast.show('Joined', 'success'); await load(); }
    catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
  }

  return (
    <div>
      <h1 className="display-md" style={{ marginBottom: 4 }}>Storage pools</h1>
      <p className="body-sm muted" style={{ marginBottom: 20 }}>Share a quota with family or a team. The owner allocates grants; members draw from the pool.</p>

      <form className="row" style={{ gap: 10, marginBottom: 24, maxWidth: 480 }} onSubmit={create}>
        <input className="input" placeholder="Pool name (e.g. Family)" value={name} onChange={(e) => setName(e.target.value)} required />
        <button className="btn btn-primary">Create pool</button>
      </form>

      {pools.length === 0 ? (
        <div className="card center" style={{ padding: 48 }}><Users size={36} strokeWidth={1.25} style={{ color: 'var(--muted)' }} /><p className="body-sm muted" style={{ marginTop: 12 }}>No pools yet.</p></div>
      ) : (
        <div className="grid grid-2">
          {pools.map((p) => (
            <div key={p.id} className="card-white">
              <div className="row between">
                <h3 className="title-md">{p.name}</h3>
                {p.is_owner ? <span className="badge badge-violet">Owner</span> : p.accepted_at ? <span className="badge badge-success">Member</span> : <span className="badge badge-warning">Invited</span>}
              </div>
              <div className="row" style={{ gap: 8, marginTop: 14 }}>
                {p.is_owner && <button className="btn btn-secondary btn-sm" onClick={() => setManage(p)}>Manage</button>}
                {!p.accepted_at && !p.is_owner && <button className="btn btn-primary btn-sm" onClick={() => accept(p.id)}>Accept invite</button>}
              </div>
            </div>
          ))}
        </div>
      )}

      {manage && <ManagePool pool={manage} onClose={() => { setManage(null); load(); }} />}
    </div>
  );

  function ManagePool({ pool, onClose }: { pool: any; onClose: () => void }) {
    const [members, setMembers] = useState<any[]>([]);
    const [storage, setStorage] = useState<any>(null);
    const [grants, setGrants] = useState<any[]>([]);
    const [email, setEmail] = useState('');
    const [grantId, setGrantId] = useState('');

    async function reload() {
      const [m, s, g] = await Promise.all([
        api<{ members: any[] }>(`/pools/${pool.id}/members`),
        api(`/pools/${pool.id}/storage`),
        api<{ grants: any[] }>('/storage/grants'),
      ]);
      setMembers(m.members); setStorage(s); setGrants(g.grants.filter((x) => !x.revoked_at && !x.pool_id && x.grant_type !== 'free_tier'));
    }
    useEffect(() => { reload().catch(() => {}); }, []);

    async function invite() {
      try { await api(`/pools/${pool.id}/members`, { method: 'POST', body: { email } }); setEmail(''); toast.show('Invited', 'success'); await reload(); }
      catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
    }
    async function allocate() {
      try { await api(`/pools/${pool.id}/grants`, { method: 'POST', body: { grant_id: grantId } }); setGrantId(''); toast.show('Allocated to pool', 'success'); await reload(); }
      catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
    }

    return (
      <Modal title={pool.name} onClose={onClose} wide>
        {storage && (
          <div className="card-white" style={{ marginBottom: 16 }}>
            <div className="row between"><span className="body-sm">Pool quota</span><span className="body-sm muted">{formatBytes(storage.used_bytes)} / {formatBytes(storage.quota_bytes)}</span></div>
          </div>
        )}
        <h4 className="title-sm" style={{ marginBottom: 10 }}>Allocate a grant to this pool</h4>
        <div className="row" style={{ gap: 10, marginBottom: 16 }}>
          <select className="select" value={grantId} onChange={(e) => setGrantId(e.target.value)}>
            <option value="">Select grant…</option>
            {grants.map((g) => <option key={g.id} value={g.id}>{g.grant_type} · {formatBytes(g.bytes)}</option>)}
          </select>
          <button className="btn btn-secondary" disabled={!grantId} onClick={allocate}>Allocate</button>
        </div>
        <h4 className="title-sm" style={{ marginBottom: 10 }}>Members</h4>
        <div className="row" style={{ gap: 10, marginBottom: 12 }}>
          <input className="input" placeholder="invite@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button className="btn btn-secondary" disabled={!email} onClick={invite}>Invite</button>
        </div>
        <table className="table"><thead><tr><th>Member</th><th>Role</th><th>Status</th></tr></thead>
          <tbody>{members.map((m) => (<tr key={m.user_id}><td>{m.display_name ?? m.user_id.slice(0, 8)}</td><td>{m.member_role}</td><td>{m.accepted_at ? 'active' : 'pending'}</td></tr>))}</tbody>
        </table>
      </Modal>
    );
  }
}
