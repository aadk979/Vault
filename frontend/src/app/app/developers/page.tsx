'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { Modal } from '@/components/Modal';
import { SensitiveOnMobile } from '@/components/SensitiveOnMobile';
import { formatDateTime } from '@/lib/format';

const SCOPES = ['files:read', 'files:write', 'files:delete', 'files:download', 'shares:read', 'shares:write', 'galleries:read', 'galleries:write', 'webhooks:write', 'storage:read'];
const EVENTS = ['file.upload', 'file.download', 'file.delete', 'file.scan_infected', 'share_link.created', 'payment.succeeded'];

export default function DevelopersPage() {
  const [tab, setTab] = useState<'keys' | 'webhooks'>('keys');
  return (
    <SensitiveOnMobile title="Developers">
      <h1 className="display-md" style={{ marginBottom: 16 }}>Developers</h1>
      <div className="pill-group" style={{ marginBottom: 20 }}>
        <button className={`pill ${tab === 'keys' ? 'active' : ''}`} onClick={() => setTab('keys')}>API keys</button>
        <button className={`pill ${tab === 'webhooks' ? 'active' : ''}`} onClick={() => setTab('webhooks')}>Webhooks</button>
      </div>
      {tab === 'keys' ? <Keys /> : <Webhooks />}
    </SensitiveOnMobile>
  );
}

function Keys() {
  const toast = useToast();
  const [keys, setKeys] = useState<any[]>([]);
  const [create, setCreate] = useState(false);
  const [created, setCreated] = useState<any>(null);

  async function load() { setKeys((await api<{ keys: any[] }>('/api-keys')).keys); }
  useEffect(() => { load().catch(() => {}); }, []);

  async function revoke(id: string) {
    if (!confirm('Revoke this key?')) return;
    await api(`/api-keys/${id}`, { method: 'DELETE' });
    toast.show('Revoked', 'success');
    await load();
  }

  return (
    <div>
      <div className="row between" style={{ marginBottom: 16 }}>
        <p className="body-sm muted">Scoped keys for the SDK and REST API. The raw key is shown once.</p>
        <button className="btn btn-primary" onClick={() => setCreate(true)}>Create key</button>
      </div>
      <div className="card-white" style={{ padding: 0 }}>
        <table className="table"><thead><tr><th>Label</th><th>Prefix</th><th>Env</th><th>Last used</th><th></th></tr></thead>
          <tbody>{keys.map((k) => (
            <tr key={k.id}>
              <td>{k.label}{k.revoked_at && <span className="badge badge-soft" style={{ marginLeft: 8 }}>revoked</span>}</td>
              <td><span className="mono">{k.key_prefix}…</span></td>
              <td>{k.environment}</td>
              <td>{k.last_used_at ? formatDateTime(k.last_used_at) : '—'}</td>
              <td>{!k.revoked_at && <button className="btn btn-danger btn-sm" onClick={() => revoke(k.id)}>Revoke</button>}</td>
            </tr>
          ))}</tbody>
        </table>
        {keys.length === 0 && <p className="body-sm muted" style={{ padding: 16 }}>No API keys yet.</p>}
      </div>

      {create && <CreateKey onClose={() => setCreate(false)} onDone={(k) => { setCreate(false); setCreated(k); load(); }} />}
      {created && (
        <Modal title="API key created" onClose={() => setCreated(null)}>
          <p className="body-sm muted" style={{ marginBottom: 12 }}>Copy this now — it won’t be shown again.</p>
          <div className="card-white"><div className="mono" style={{ wordBreak: 'break-all' }}>{created.key}</div></div>
          <button className="btn btn-primary btn-block" style={{ marginTop: 16 }} onClick={() => { navigator.clipboard.writeText(created.key); toast.show('Copied', 'success'); }}>Copy key</button>
        </Modal>
      )}
    </div>
  );

  function CreateKey({ onClose, onDone }: { onClose: () => void; onDone: (k: any) => void }) {
    const [label, setLabel] = useState('');
    const [env, setEnv] = useState<'live' | 'test'>('test');
    const [scopes, setScopes] = useState<string[]>(['files:read', 'files:write']);
    async function submit(e: React.FormEvent) {
      e.preventDefault();
      try {
        const k = await api<any>('/api-keys', { method: 'POST', body: { label, environment: env, scopes } });
        onDone(k);
      } catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
    }
    return (
      <Modal title="Create API key" onClose={onClose}>
        <form onSubmit={submit}>
          <div className="field"><label className="label">Label</label><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} required /></div>
          <div className="field"><label className="label">Environment</label>
            <select className="select" value={env} onChange={(e) => setEnv(e.target.value as any)}><option value="test">test</option><option value="live">live</option></select>
          </div>
          <div className="field"><label className="label">Scopes</label>
            <div className="row wrap" style={{ gap: 8 }}>
              {SCOPES.map((s) => (
                <label key={s} className="badge" style={{ cursor: 'pointer', background: scopes.includes(s) ? 'var(--primary)' : 'var(--surface-card)', color: scopes.includes(s) ? '#fff' : 'var(--ink)' }}>
                  <input type="checkbox" hidden checked={scopes.includes(s)} onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((x) => x !== s))} />{s}
                </label>
              ))}
            </div>
          </div>
          <button className="btn btn-primary btn-block" disabled={scopes.length === 0}>Create</button>
        </form>
      </Modal>
    );
  }
}

function Webhooks() {
  const toast = useToast();
  const [endpoints, setEndpoints] = useState<any[]>([]);
  const [create, setCreate] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);

  async function load() { setEndpoints((await api<{ endpoints: any[] }>('/webhooks')).endpoints); }
  useEffect(() => { load().catch(() => {}); }, []);

  async function test(id: string) { await api(`/webhooks/${id}/test`, { method: 'POST', body: {} }); toast.show('Test ping queued', 'success'); }
  async function del(id: string) { if (!confirm('Delete endpoint?')) return; await api(`/webhooks/${id}`, { method: 'DELETE' }); await load(); }

  return (
    <div>
      <div className="row between" style={{ marginBottom: 16 }}>
        <p className="body-sm muted">Signed (HMAC-SHA256) delivery with retries. The signing secret is shown once.</p>
        <button className="btn btn-primary" onClick={() => setCreate(true)}>Add endpoint</button>
      </div>
      <div className="stack">
        {endpoints.map((e) => (
          <div key={e.id} className="card-white">
            <div className="row between">
              <div><div className="title-sm">{e.url}</div><div className="caption muted" style={{ marginTop: 4 }}>{(e.events ?? []).join(', ')}</div></div>
              <div className="row" style={{ gap: 8 }}>
                <span className={`badge ${e.enabled ? 'badge-success' : 'badge-soft'}`}>{e.enabled ? 'enabled' : 'disabled'}</span>
                <button className="btn btn-secondary btn-sm" onClick={() => test(e.id)}>Test</button>
                <button className="btn btn-danger btn-sm" onClick={() => del(e.id)}>Delete</button>
              </div>
            </div>
          </div>
        ))}
        {endpoints.length === 0 && <div className="card center" style={{ padding: 40 }}><p className="body-sm muted">No webhook endpoints.</p></div>}
      </div>

      {create && (
        <CreateWebhook onClose={() => setCreate(false)} onDone={(s) => { setCreate(false); setSecret(s); load(); }} />
      )}
      {secret && (
        <Modal title="Webhook secret" onClose={() => setSecret(null)}>
          <p className="body-sm muted" style={{ marginBottom: 12 }}>Store this signing secret — shown once.</p>
          <div className="card-white"><div className="mono" style={{ wordBreak: 'break-all' }}>{secret}</div></div>
          <button className="btn btn-primary btn-block" style={{ marginTop: 16 }} onClick={() => { navigator.clipboard.writeText(secret); toast.show('Copied', 'success'); }}>Copy secret</button>
        </Modal>
      )}
    </div>
  );

  function CreateWebhook({ onClose, onDone }: { onClose: () => void; onDone: (secret: string) => void }) {
    const [url, setUrl] = useState('');
    const [events, setEvents] = useState<string[]>(['file.upload']);
    async function submit(e: React.FormEvent) {
      e.preventDefault();
      try {
        const r = await api<any>('/webhooks', { method: 'POST', body: { url, events, environment: 'test' } });
        onDone(r.secret);
      } catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
    }
    return (
      <Modal title="Add webhook endpoint" onClose={onClose}>
        <form onSubmit={submit}>
          <div className="field"><label className="label">URL</label><input className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com/hooks" required /></div>
          <div className="field"><label className="label">Events</label>
            <div className="row wrap" style={{ gap: 8 }}>
              {EVENTS.map((ev) => (
                <label key={ev} className="badge" style={{ cursor: 'pointer', background: events.includes(ev) ? 'var(--primary)' : 'var(--surface-card)', color: events.includes(ev) ? '#fff' : 'var(--ink)' }}>
                  <input type="checkbox" hidden checked={events.includes(ev)} onChange={(e) => setEvents(e.target.checked ? [...events, ev] : events.filter((x) => x !== ev))} />{ev}
                </label>
              ))}
            </div>
          </div>
          <button className="btn btn-primary btn-block" disabled={events.length === 0}>Create</button>
        </form>
      </Modal>
    );
  }
}
