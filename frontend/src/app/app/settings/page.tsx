'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/Toast';
import { Modal } from '@/components/Modal';
import { formatDateTime } from '@/lib/format';

export default function SettingsPage() {
  const { me, refresh, logout } = useAuth();
  const toast = useToast();
  const [name, setName] = useState('');
  const [sessions, setSessions] = useState<any[]>([]);
  const [exports, setExports] = useState<any | null>(null);
  const [mfa, setMfa] = useState<any>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [del, setDel] = useState(false);

  useEffect(() => { setName(me?.user.display_name ?? ''); }, [me]);
  useEffect(() => { api<{ sessions: any[] }>('/auth/sessions').then((r) => setSessions(r.sessions)).catch(() => {}); }, []);

  async function saveProfile() {
    await api('/user/me', { method: 'PATCH', body: { display_name: name } });
    toast.show('Saved', 'success');
    await refresh();
  }
  async function revoke(jti: string) {
    await api(`/auth/sessions/${jti}`, { method: 'DELETE' });
    setSessions((s) => s.filter((x) => x.jti !== jti));
  }
  async function startMfa() {
    const r = await api<any>('/auth/mfa/totp/setup', { method: 'POST', body: {} });
    setMfa(r);
  }
  async function verifyMfa(code: string) {
    try {
      const r = await api<any>('/auth/mfa/totp/verify', { method: 'POST', body: { code } });
      setCodes(r.backup_codes);
      setMfa(null);
      toast.show('Two-factor enabled', 'success');
    } catch (e: any) { toast.show(e.message ?? 'Invalid code', 'error'); }
  }
  async function requestExport() {
    const r = await api<any>('/user/export', { method: 'POST', body: {} });
    toast.show('Export queued', 'success');
    pollExport(r.export_id);
  }
  async function pollExport(id: string) {
    const r = await api<any>(`/user/export/${id}`);
    setExports(r);
    if (r.export.status !== 'ready' && r.export.status !== 'failed') setTimeout(() => pollExport(id), 3000);
  }

  return (
    <div style={{ maxWidth: 720 }}>
      <h1 className="display-md" style={{ marginBottom: 20 }}>Settings</h1>

      <section className="card-white" style={{ marginBottom: 20 }}>
        <h3 className="title-md" style={{ marginBottom: 12 }}>Profile</h3>
        <div className="field"><label className="label">Email</label><input className="input" value={me?.user.email ?? ''} disabled />
          {!me?.user.email_verified && <div className="help" style={{ color: 'var(--warning)' }}>Email not verified.</div>}
        </div>
        <div className="field"><label className="label">Display name</label><input className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <button className="btn btn-primary" onClick={saveProfile}>Save</button>
      </section>

      <section className="card-white" style={{ marginBottom: 20 }}>
        <h3 className="title-md" style={{ marginBottom: 12 }}>Two-factor authentication</h3>
        <p className="body-sm muted" style={{ marginBottom: 12 }}>Add a TOTP authenticator for extra security and for sensitive actions.</p>
        <button className="btn btn-secondary" onClick={startMfa}>Set up authenticator</button>
      </section>

      <section className="card-white" style={{ marginBottom: 20 }}>
        <h3 className="title-md" style={{ marginBottom: 12 }}>Active sessions</h3>
        <table className="table"><thead><tr><th>Device</th><th>IP</th><th>Created</th><th></th></tr></thead>
          <tbody>{sessions.filter((s) => !s.revoked).map((s) => (
            <tr key={s.jti}><td>{(s.user_agent ?? 'Unknown').slice(0, 36)}</td><td>{s.ip ?? '—'}</td><td>{formatDateTime(s.created_at)}</td>
              <td><button className="btn btn-danger btn-sm" onClick={() => revoke(s.jti)}>Revoke</button></td></tr>
          ))}</tbody>
        </table>
      </section>

      <section className="card-white" style={{ marginBottom: 20 }}>
        <h3 className="title-md" style={{ marginBottom: 12 }}>Data export (PDPA)</h3>
        <p className="body-sm muted" style={{ marginBottom: 12 }}>Download a ZIP of your account info, file metadata, audit log, and all file bytes.</p>
        <div className="row" style={{ gap: 10 }}>
          <button className="btn btn-secondary" onClick={requestExport}>Request export</button>
          {exports && <span className="badge badge-soft">{exports.export.status}</span>}
          {exports?.download_url && <a className="btn btn-primary btn-sm" href={exports.download_url} target="_blank" rel="noreferrer">Download ZIP</a>}
        </div>
      </section>

      <section className="card-white" style={{ borderColor: 'var(--error)' }}>
        <h3 className="title-md" style={{ marginBottom: 8, color: 'var(--error)' }}>Danger zone</h3>
        <p className="body-sm muted" style={{ marginBottom: 12 }}>Soft-delete your account. You have {30} days to reactivate with a new email and recovery token.</p>
        <button className="btn btn-danger" onClick={() => setDel(true)}>Delete account</button>
      </section>

      {mfa && <MfaModal mfa={mfa} onClose={() => setMfa(null)} onVerify={verifyMfa} />}
      {codes && (
        <Modal title="Backup codes" onClose={() => setCodes(null)}>
          <p className="body-sm muted" style={{ marginBottom: 12 }}>Save these one-time codes somewhere safe.</p>
          <div className="card-white"><div className="mono" style={{ lineHeight: 2 }}>{codes.join('  ')}</div></div>
        </Modal>
      )}
      {del && <DeleteModal hasMfa={false} onClose={() => setDel(false)} onDeleted={logout} />}
    </div>
  );

  function MfaModal({ mfa, onClose, onVerify }: { mfa: any; onClose: () => void; onVerify: (code: string) => void }) {
    const [code, setCode] = useState('');
    return (
      <Modal title="Set up two-factor" onClose={onClose}>
        <div className="center" style={{ marginBottom: 16 }}>
          <img src={mfa.qr_data_url} alt="QR" style={{ width: 180, height: 180 }} />
          <div className="mono" style={{ marginTop: 8, fontSize: 11, wordBreak: 'break-all' }}>{mfa.secret}</div>
        </div>
        <div className="field"><label className="label">Enter the 6-digit code</label><input className="input" value={code} onChange={(e) => setCode(e.target.value)} /></div>
        <button className="btn btn-primary btn-block" onClick={() => onVerify(code)}>Verify & enable</button>
      </Modal>
    );
  }

  function DeleteModal({ onClose, onDeleted }: { hasMfa: boolean; onClose: () => void; onDeleted: () => void }) {
    const [totp, setTotp] = useState('');
    const [busy, setBusy] = useState(false);
    async function confirm() {
      setBusy(true);
      try {
        await api('/user/me', { method: 'DELETE', body: { totp_code: totp || undefined } });
        toast.show('Account scheduled for deletion', 'success');
        onDeleted();
      } catch (e: any) { toast.show(e.message ?? 'Failed (MFA may be required)', 'error'); setBusy(false); }
    }
    return (
      <Modal title="Delete account" onClose={onClose}>
        <p className="body-sm" style={{ marginBottom: 12 }}>This soft-deletes your account and pseudonymises your email. A recovery link is emailed (printed to the backend console in dev).</p>
        <div className="field"><label className="label">Authenticator code (if 2FA enabled)</label><input className="input" value={totp} onChange={(e) => setTotp(e.target.value)} /></div>
        <button className="btn btn-danger btn-block" onClick={confirm} disabled={busy}>{busy ? 'Deleting…' : 'Permanently schedule deletion'}</button>
      </Modal>
    );
  }
}
