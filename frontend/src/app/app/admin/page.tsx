'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { Modal } from '@/components/Modal';
import { formatBytes, formatDateTime } from '@/lib/format';

export default function AdminPage() {
  const [tab, setTab] = useState<'users' | 'audit' | 'settings'>('users');
  return (
    <div>
      <h1 className="display-md" style={{ marginBottom: 16 }}>Admin</h1>
      <div className="pill-group" style={{ marginBottom: 20 }}>
        <button className={`pill ${tab === 'users' ? 'active' : ''}`} onClick={() => setTab('users')}>Users</button>
        <button className={`pill ${tab === 'audit' ? 'active' : ''}`} onClick={() => setTab('audit')}>Audit & integrity</button>
        <button className={`pill ${tab === 'settings' ? 'active' : ''}`} onClick={() => setTab('settings')}>Settings</button>
      </div>
      {tab === 'users' ? <Users /> : tab === 'audit' ? <AuditAdmin /> : <Settings />}
    </div>
  );
}

function Settings() {
  const toast = useToast();
  const [mib, setMib] = useState('');
  const [current, setCurrent] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    const r = await api<{ max_render_bytes: number }>('/admin/config');
    setCurrent(r.max_render_bytes);
    setMib(String(Math.round((r.max_render_bytes / (1024 * 1024)) * 100) / 100));
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function save() {
    const bytes = Math.round(parseFloat(mib) * 1024 * 1024);
    if (!Number.isFinite(bytes) || bytes < 0) { toast.show('Enter a valid size in MiB', 'error'); return; }
    setSaving(true);
    try {
      const r = await api<{ max_render_bytes: number }>('/admin/config', { method: 'PATCH', body: { max_render_bytes: bytes } });
      setCurrent(r.max_render_bytes);
      toast.show('Render limit updated', 'success');
    } catch (e: any) {
      toast.show(e.message ?? 'Failed to update', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card-white" style={{ maxWidth: 520 }}>
      <h3 className="title-md">In-browser preview limit</h3>
      <p className="body-sm muted" style={{ margin: '6px 0 16px' }}>
        Files at or below this size (and of a supported format — images, PDF, text,
        CSV, JSON) can be previewed in the browser. Larger files are download-only.
        Applies immediately to all files; nothing is re-processed.
      </p>
      <div className="row" style={{ gap: 10, alignItems: 'flex-end' }}>
        <label className="stack" style={{ gap: 6 }}>
          <span className="caption muted">Max render size (MiB)</span>
          <input className="input" type="number" min={0} step="0.5" value={mib} onChange={(e) => setMib(e.target.value)} style={{ maxWidth: 160 }} />
        </label>
        <button className="btn btn-primary" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
      {current != null && <p className="caption muted" style={{ marginTop: 12 }}>Current: {formatBytes(current)} ({current.toLocaleString()} bytes)</p>}
    </div>
  );
}

function Users() {
  const toast = useToast();
  const [users, setUsers] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [manage, setManage] = useState<any>(null);

  async function load() {
    const r = await api<any>('/admin/users', { query: { search, status: status || undefined, limit: 100 } });
    setUsers(r.users);
  }
  useEffect(() => { const t = setTimeout(() => load().catch(() => {}), 250); return () => clearTimeout(t); }, [search, status]);

  async function action(id: string, path: string, body?: any) {
    try {
      await api(`/admin/users/${id}/${path}`, { method: 'POST', body: body ?? {} });
      toast.show('Done', 'success');
      await load();
      if (manage?.id === id) setManage((m: any) => ({ ...m }));
    } catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
  }

  return (
    <div>
      <div className="row" style={{ gap: 10, marginBottom: 16 }}>
        <input className="input" placeholder="Search by email…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 280 }} />
        <select className="select" value={status} onChange={(e) => setStatus(e.target.value)} style={{ maxWidth: 160 }}>
          <option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="soft_deleted">Deleted</option>
        </select>
      </div>
      <div className="card-white" style={{ padding: 0 }}>
        <table className="table"><thead><tr><th>Email</th><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}>
              <td>{u.email}</td><td>{u.display_name ?? '—'}</td>
              <td><span className={`badge ${u.role === 'admin' ? 'badge-violet' : 'badge-soft'}`}>{u.role}</span></td>
              <td><span className={`badge ${u.status === 'active' ? 'badge-success' : u.status === 'suspended' ? 'badge-warning' : 'badge-soft'}`}>{u.status}</span></td>
              <td><button className="btn btn-secondary btn-sm" onClick={() => setManage(u)}>Manage</button></td>
            </tr>
          ))}</tbody>
        </table>
      </div>

      {manage && (
        <Modal title={manage.email} onClose={() => setManage(null)} wide>
          <UserStorage id={manage.id} />
          <div className="row wrap" style={{ gap: 8, margin: '16px 0' }}>
            {manage.status === 'active'
              ? <button className="btn btn-secondary btn-sm" onClick={() => action(manage.id, 'suspend')}>Suspend</button>
              : manage.status === 'suspended'
                ? <button className="btn btn-secondary btn-sm" onClick={() => action(manage.id, 'unsuspend')}>Unsuspend</button>
                : null}
            {manage.role === 'user'
              ? <button className="btn btn-secondary btn-sm" onClick={() => action(manage.id, 'promote')}>Promote to admin</button>
              : <button className="btn btn-secondary btn-sm" onClick={() => action(manage.id, 'demote')}>Demote to user</button>}
            <button className="btn btn-danger btn-sm" onClick={() => { if (confirm('Soft-delete this account?')) action(manage.id, 'soft-delete'); }}>Soft-delete</button>
          </div>
          <UserFiles id={manage.id} />
        </Modal>
      )}
    </div>
  );

  function UserStorage({ id }: { id: string }) {
    const [s, setS] = useState<any>(null);
    useEffect(() => { api(`/admin/users/${id}/storage`).then(setS).catch(() => {}); }, [id]);
    if (!s) return null;
    return <div className="card-white"><div className="row between"><span className="body-sm">Storage</span><span className="body-sm muted">{formatBytes(s.used_bytes)} / {formatBytes(s.quota_bytes)} ({s.pct_used}%)</span></div></div>;
  }

  function UserFiles({ id }: { id: string }) {
    const [files, setFiles] = useState<any[]>([]);
    useEffect(() => { api<{ files: any[] }>(`/admin/users/${id}/files`).then((r) => setFiles(r.files)).catch(() => {}); }, [id]);
    return (
      <div style={{ marginTop: 8 }}>
        <h4 className="title-sm" style={{ marginBottom: 8 }}>Files (metadata only)</h4>
        {files.length === 0 ? <p className="body-sm muted">No files.</p> : (
          <table className="table"><thead><tr><th>Name</th><th>Size</th><th>Scan</th><th>Status</th></tr></thead>
            <tbody>{files.map((f) => (<tr key={f.id}><td>{f.original_filename}</td><td>{formatBytes(f.size_bytes)}</td><td>{f.scan_status}</td><td>{f.status}</td></tr>))}</tbody>
          </table>
        )}
      </div>
    );
  }
}

function AuditAdmin() {
  const toast = useToast();
  const [events, setEvents] = useState<any[]>([]);
  const [checkpoints, setCheckpoints] = useState<any[]>([]);

  async function load() {
    const [a, c] = await Promise.all([api<any>('/admin/audit', { query: { limit: 50 } }), api<any>('/admin/audit/checkpoints')]);
    setEvents(a.events); setCheckpoints(c.checkpoints);
  }
  useEffect(() => { load().catch(() => {}); }, []);

  async function verify() {
    const r = await api<any>('/admin/audit/verify', { method: 'POST', body: {} });
    toast.show(r.verified ? 'All checkpoints verified' : 'Verification FAILED', r.verified ? 'success' : 'error');
  }

  return (
    <div>
      <div className="card-white" style={{ marginBottom: 20 }}>
        <div className="row between"><h3 className="title-md">External audit checkpoints</h3><button className="btn btn-secondary btn-sm" onClick={verify}>Verify integrity</button></div>
        <table className="table" style={{ marginTop: 12 }}><thead><tr><th>Range</th><th>Rows</th><th>Digest</th><th>Signed</th></tr></thead>
          <tbody>{checkpoints.map((c) => (<tr key={c.id}><td>{c.from_audit_id}–{c.to_audit_id}</td><td>{c.row_count}</td><td><span className="mono" style={{ fontSize: 11 }}>{c.batch_sha256.slice(0, 16)}…</span></td><td>{formatDateTime(c.signed_at)}</td></tr>))}</tbody>
        </table>
        {checkpoints.length === 0 && <p className="body-sm muted" style={{ marginTop: 8 }}>No checkpoints yet (the audit-checkpoint worker runs every ~5 min).</p>}
      </div>
      <div className="card-white" style={{ padding: 0 }}>
        <div style={{ padding: 16 }}><h3 className="title-md">Cross-user audit log</h3></div>
        <table className="table"><thead><tr><th>Event</th><th>Actor</th><th>Subject</th><th>When</th></tr></thead>
          <tbody>{events.map((e) => (<tr key={e.id}><td><span className="badge badge-soft">{e.event_type}</span></td><td>{e.actor_type}</td><td>{e.subject_user_id?.slice(0, 8) ?? '—'}</td><td>{formatDateTime(e.created_at)}</td></tr>))}</tbody>
        </table>
      </div>
    </div>
  );
}
