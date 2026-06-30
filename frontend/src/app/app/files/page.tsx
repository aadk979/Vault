'use client';

import { useEffect, useRef, useState, useCallback } from 'react';
import { api, ApiError, API_URL, getAccess } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/Toast';
import { Modal } from '@/components/Modal';
import { FileIcon } from '@/components/FileIcon';
import { formatBytes, formatDate, sha256Hex, renderCategory, type RenderInfo } from '@/lib/format';
import { ArrowUp, ArrowDown, FolderOpen, FileImage, Eye } from 'lucide-react';

interface FileRow {
  id: string; original_filename: string; mime_type: string; size_bytes: number;
  client_encrypted: boolean; scan_status: string; created_at: string;
  pool_id: string | null;
}

interface PoolRow { id: string; name: string; is_owner: boolean; accepted_at: string | null; }

export default function FilesPage() {
  const { refresh } = useAuth();
  const toast = useToast();
  const [files, setFiles] = useState<FileRow[]>([]);
  const [render, setRender] = useState<RenderInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('uploaded_at');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [detail, setDetail] = useState<FileRow | null>(null);
  const [uploading, setUploading] = useState<{ name: string; pct: number } | null>(null);
  const [encrypt, setEncrypt] = useState(false);
  const [pools, setPools] = useState<PoolRow[]>([]);
  const [scope, setScope] = useState(''); // '' = personal storage; otherwise a pool id
  const [poolStorage, setPoolStorage] = useState<{ quota_bytes: number; used_bytes: number; available_bytes: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await api<{ files: FileRow[]; render: RenderInfo }>('/files', { query: { search, sort, dir, limit: 100, pool_id: scope || undefined } });
      setFiles(res.files);
      setRender(res.render);
    } catch (e) {
      if (!silent) toast.show(e instanceof ApiError ? e.message : 'Failed to load files', 'error');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [search, sort, dir, scope, toast]);

  useEffect(() => {
    const t = setTimeout(() => load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  // Pools the user can write to (owns, or has accepted an invite to).
  useEffect(() => {
    api<{ pools: PoolRow[] }>('/pools')
      .then((r) => setPools(r.pools.filter((p) => p.is_owner || p.accepted_at)))
      .catch(() => {});
  }, []);

  // Show the shared pool quota when viewing a pool (refresh after uploads).
  useEffect(() => {
    if (!scope) { setPoolStorage(null); return; }
    api<typeof poolStorage>(`/pools/${scope}/storage`).then(setPoolStorage).catch(() => setPoolStorage(null));
  }, [scope, files]);

  // While any file is still being scanned, poll quietly so the badge advances
  // from "Scanning…" to its terminal state without a manual refresh.
  const scanning = files.some((f) => f.scan_status === 'pending' || f.scan_status === 'queued');
  useEffect(() => {
    if (!scanning) return;
    const t = setInterval(() => load(true), 3000);
    return () => clearInterval(t);
  }, [scanning, load]);

  async function doUpload(file: File) {
    setUploading({ name: file.name, pct: 5 });
    try {
      const hash = await sha256Hex(file);
      setUploading({ name: file.name, pct: 20 });
      const init = await api<any>('/files/upload', {
        method: 'POST',
        body: {
          filename: file.name,
          mime_type: file.type || 'application/octet-stream',
          size_bytes: file.size,
          content_sha256_hex: hash,
          client_encrypted: encrypt,
          pool_id: scope || undefined,
        },
      });
      if (init.deduped) {
        setUploading({ name: file.name, pct: 100 });
        toast.show('Uploaded (deduplicated — no bytes re-sent)', 'success');
      } else {
        setUploading({ name: file.name, pct: 50 });
        const put = await fetch(init.upload_url, {
          method: 'PUT',
          headers: { 'Content-Type': file.type || 'application/octet-stream' },
          body: file,
        });
        if (!put.ok) throw new ApiError(put.status, 'UPLOAD', 'Upload to storage failed');
        setUploading({ name: file.name, pct: 85 });
        await api('/files/upload/complete', { method: 'POST', body: { file_id: init.file_id } });
        toast.show('Uploaded', 'success');
      }
      await load();
      await refresh();
    } catch (e) {
      toast.show(e instanceof ApiError ? e.message : 'Upload failed', 'error');
    } finally {
      setUploading(null);
    }
  }

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const list = Array.from(e.target.files ?? []);
    for (const f of list) await doUpload(f);
    if (fileInput.current) fileInput.current.value = '';
  }

  async function move(id: string, poolId: string | null) {
    try {
      await api(`/files/${id}/move`, { method: 'POST', body: { pool_id: poolId } });
      toast.show(poolId ? 'Moved to pool' : 'Moved to personal storage', 'success');
      setDetail(null);
      await load();
      await refresh();
    } catch (e) {
      toast.show(e instanceof ApiError ? e.message : 'Move failed', 'error');
    }
  }

  async function del(id: string) {
    if (!confirm('Move this file to trash?')) return;
    try {
      await api(`/files/${id}`, { method: 'DELETE' });
      toast.show('Moved to trash', 'success');
      setDetail(null);
      await load();
      await refresh();
    } catch (e) {
      toast.show(e instanceof ApiError ? e.message : 'Delete failed', 'error');
    }
  }

  return (
    <div>
      <div className="row between" style={{ marginBottom: 20 }}>
        <div>
          <h1 className="display-md">Files</h1>
          <p className="body-sm muted">
            {scope ? `${pools.find((p) => p.id === scope)?.name ?? 'Pool'} · shared` : 'Personal storage'}
            {' · '}{files.length} file{files.length === 1 ? '' : 's'}
          </p>
        </div>
        <div className="row" style={{ gap: 10 }}>
          {pools.length > 0 && (
            <select className="select" value={scope} onChange={(e) => setScope(e.target.value)} style={{ maxWidth: 200 }} title="Storage scope">
              <option value="">Personal storage</option>
              {pools.map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_owner ? ' (owner)' : ''}</option>)}
            </select>
          )}
          <label className="row caption" style={{ gap: 6, cursor: 'pointer' }}>
            <input type="checkbox" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} /> Encrypt client-side
          </label>
          <input ref={fileInput} type="file" multiple hidden onChange={onPick} />
          <button className="btn btn-primary" onClick={() => fileInput.current?.click()} disabled={!!uploading}>
            {uploading ? 'Uploading…' : scope ? 'Upload to pool' : 'Upload files'}
          </button>
        </div>
      </div>

      {scope && poolStorage && (
        <div className="card-white" style={{ marginBottom: 16, padding: 14 }}>
          <div className="row between">
            <span className="body-sm">Shared pool quota</span>
            <span className="caption muted">{formatBytes(poolStorage.used_bytes)} / {formatBytes(poolStorage.quota_bytes)} used</span>
          </div>
          <div className="progress" style={{ marginTop: 8 }}>
            <span style={{ width: `${poolStorage.quota_bytes ? Math.min(100, (poolStorage.used_bytes / poolStorage.quota_bytes) * 100) : 0}%` }} />
          </div>
        </div>
      )}

      {uploading && (
        <div className="card-white" style={{ marginBottom: 16, padding: 14 }}>
          <div className="row between"><span className="body-sm">{uploading.name}</span><span className="caption muted">{uploading.pct}%</span></div>
          <div className="progress" style={{ marginTop: 8 }}><span style={{ width: `${uploading.pct}%` }} /></div>
        </div>
      )}

      <div className="row" style={{ gap: 10, marginBottom: 16 }}>
        <input className="input" placeholder="Search files…" value={search} onChange={(e) => setSearch(e.target.value)} style={{ maxWidth: 320 }} />
        <select className="select" value={sort} onChange={(e) => setSort(e.target.value)} style={{ maxWidth: 160 }}>
          <option value="uploaded_at">Date</option>
          <option value="name">Name</option>
          <option value="size">Size</option>
          <option value="type">Type</option>
        </select>
        <button className="icon-btn" onClick={() => setDir(dir === 'asc' ? 'desc' : 'asc')} title="Toggle direction">{dir === 'asc' ? <ArrowUp size={16} /> : <ArrowDown size={16} />}</button>
      </div>

      {loading ? (
        <div className="spinner" />
      ) : files.length === 0 ? (
        <div className="card center" style={{ padding: 48 }}>
          <FolderOpen size={40} strokeWidth={1.25} style={{ color: 'var(--muted)' }} />
          <h3 className="title-md" style={{ marginTop: 12 }}>No files yet</h3>
          <p className="body-sm muted">{scope ? 'No files in this pool yet. Upload one or move a file here.' : 'Upload your first file to get started.'}</p>
        </div>
      ) : (
        <div className="tile-grid">
          {files.map((f) => {
            const cat = renderCategory(f, render);
            return (
            <div key={f.id} className="file-tile" onClick={() => setDetail(f)}>
              <div className="file-thumb">
                {cat === 'image' ? <Thumb id={f.id} /> : <FileIcon mime={f.mime_type} size={36} />}
              </div>
              <div className="file-tile-body">
                <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                  {cat && <Eye size={13} strokeWidth={2} style={{ color: 'var(--accent, #7c5cff)', flexShrink: 0 }} aria-label="Previewable" />}
                  <div className="title-sm" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{f.original_filename}</div>
                </div>
                <div className="row between" style={{ marginTop: 6 }}>
                  <span className="caption muted">{formatBytes(f.size_bytes)}</span>
                  <ScanBadge status={f.scan_status} encrypted={f.client_encrypted} />
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}

      {detail && <FileDetail file={detail} pools={pools} onClose={() => setDetail(null)} onDelete={() => del(detail.id)} onMove={(poolId) => move(detail.id, poolId)} />}
    </div>
  );
}

const SCAN_COLOR: Record<string, string> = {
  clean: 'badge-success', infected: 'badge-error', pending: 'badge-warning',
  queued: 'badge-warning', skipped: 'badge-soft', error: 'badge-error',
};
const SCAN_LABEL: Record<string, string> = {
  clean: 'Clean', infected: 'Infected', pending: 'Pending',
  queued: 'Scanning…', skipped: 'Skipped', error: 'Scan failed',
};

function ScanBadge({ status, encrypted }: { status: string; encrypted: boolean }) {
  // Encrypted files are still scanned (ciphertext reads clean); show the scan
  // state while it's in progress, then the encrypted marker once it's settled.
  if (encrypted && (status === 'clean' || status === 'skipped')) {
    return <span className="badge badge-violet caption">Encrypted</span>;
  }
  return <span className={`badge ${SCAN_COLOR[status] ?? 'badge-soft'} caption`}>{SCAN_LABEL[status] ?? status}</span>;
}

function Thumb({ id }: { id: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    api<{ thumbnail_url: string | null }>(`/files/${id}/thumbnail`, { query: { variant: '400w' } })
      .then((r) => on && setUrl(r.thumbnail_url))
      .catch(() => {});
    return () => { on = false; };
  }, [id]);
  return url ? <img src={url} alt="" /> : <FileImage size={36} strokeWidth={1.5} />;
}

/**
 * In-browser preview for a renderable file. Images/video use native elements;
 * everything else (pdf, text, csv, json, html, markdown) is rendered by the
 * browser inside an iframe pointed at the presigned URL — which avoids any S3
 * CORS requirement (an iframe is a navigation, not a fetch). Non-pdf documents
 * are sandboxed so embedded HTML can't run scripts.
 */
function Preview({ url, category }: { url: string; category: string }) {
  const box: React.CSSProperties = { width: '100%', borderRadius: 12, marginBottom: 16, background: 'var(--surface-card)' };
  if (category === 'image') {
    return <img src={url} alt="" style={{ ...box, maxHeight: 360, objectFit: 'contain' }} />;
  }
  if (category === 'video') {
    return <video src={url} controls style={{ ...box, maxHeight: 360 }} />;
  }
  return (
    <iframe
      src={url}
      title="File preview"
      style={{ ...box, height: 440, border: '1px solid var(--border, #e5e7eb)' }}
      sandbox={category === 'pdf' ? undefined : ''}
    />
  );
}

function FileDetail({ file, pools, onClose, onDelete, onMove }: { file: FileRow; pools: PoolRow[]; onClose: () => void; onDelete: () => void; onMove: (poolId: string | null) => void }) {
  const toast = useToast();
  const [meta, setMeta] = useState<any>(null);
  const [share, setShare] = useState(false);
  const [moveTo, setMoveTo] = useState('');
  // Destinations = personal + every writable pool, minus where the file already is.
  const destinations = [{ id: '', name: 'Personal storage' }, ...pools.map((p) => ({ id: p.id, name: p.name }))]
    .filter((d) => (d.id || null) !== (file.pool_id ?? null));

  useEffect(() => {
    let on = true;
    let timer: ReturnType<typeof setTimeout>;
    const fetchMeta = async () => {
      try {
        const m = await api<any>(`/files/${file.id}`);
        if (!on) return;
        setMeta(m);
        // Keep refreshing until the scan reaches a terminal state, so the modal
        // (and its render preview, which only appears once clean) stays current.
        if (m.scan_status === 'pending' || m.scan_status === 'queued') {
          timer = setTimeout(fetchMeta, 3000);
        }
      } catch {
        /* ignore transient errors */
      }
    };
    fetchMeta();
    return () => { on = false; clearTimeout(timer); };
  }, [file.id]);

  const scanStatus = meta?.scan_status ?? file.scan_status;

  async function download() {
    try {
      if (meta?.content_url) {
        window.open(meta.content_url, '_blank');
        return;
      }
      const r = await api<any>(`/files/${file.id}/download-link`, { method: 'POST', body: {} });
      window.open(r.url, '_blank');
    } catch (e) {
      toast.show(e instanceof ApiError ? e.message : 'Download failed', 'error');
    }
  }

  return (
    <Modal title={file.original_filename} onClose={onClose} wide>
      {meta?.content_url && meta?.render_category ? (
        <Preview url={meta.content_url} category={meta.render_category} />
      ) : meta && !file.client_encrypted && (scanStatus === 'clean' || scanStatus === 'skipped') ? (
        <p className="caption muted" style={{ marginBottom: 16 }}>
          No preview for this file — its format isn’t supported or it exceeds the render size limit. Use Download to open it.
        </p>
      ) : null}
      <div className="stack" style={{ gap: 8 }}>
        <Row k="Size" v={formatBytes(file.size_bytes)} />
        <Row k="Type" v={file.mime_type} />
        <Row k="Uploaded" v={formatDate(file.created_at)} />
        <Row k="Scan" v={<ScanBadge status={scanStatus} encrypted={file.client_encrypted} />} />
        <Row k="SHA-256" v={<span className="mono" style={{ fontSize: 11 }}>{meta?.content_sha256?.slice(0, 32)}…</span>} />
        <Row k="Location" v={file.pool_id ? (pools.find((p) => p.id === file.pool_id)?.name ?? 'Pool') : 'Personal storage'} />
      </div>
      {destinations.length > 0 && (
        <div className="row" style={{ gap: 10, marginTop: 16, alignItems: 'center' }}>
          <span className="caption muted">Move to</span>
          <select className="select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} style={{ flex: 1 }}>
            <option value="">Select destination…</option>
            {destinations.map((d) => <option key={d.id} value={d.id || '__personal__'}>{d.name}</option>)}
          </select>
          <button className="btn btn-secondary" disabled={!moveTo} onClick={() => onMove(moveTo === '__personal__' ? null : moveTo)}>Move</button>
        </div>
      )}
      <div className="row" style={{ gap: 10, marginTop: 20 }}>
        <button className="btn btn-primary grow" onClick={download}>Download</button>
        <button className="btn btn-secondary" onClick={() => setShare(true)}>Share</button>
        <button className="btn btn-danger" onClick={onDelete}>Delete</button>
      </div>
      {share && <ShareModal fileId={file.id} onClose={() => setShare(false)} />}
    </Modal>
  );
}

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return <div className="row between"><span className="caption muted">{k}</span><span className="body-sm">{v}</span></div>;
}

function ShareModal({ fileId, onClose }: { fileId: string; onClose: () => void }) {
  const toast = useToast();
  const [link, setLink] = useState<string | null>(null);
  const [opts, setOpts] = useState({ password: '', max_uses: '', allow_download: true });
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);

  async function createLink() {
    setBusy(true);
    try {
      const r = await api<any>(`/files/${fileId}/share/link`, {
        method: 'POST',
        body: {
          password: opts.password || undefined,
          max_uses: opts.max_uses ? Number(opts.max_uses) : undefined,
          allow_download: opts.allow_download,
        },
      });
      setLink(r.url);
    } catch (e) {
      toast.show(e instanceof ApiError ? e.message : 'Failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function shareUser() {
    setBusy(true);
    try {
      await api(`/files/${fileId}/share/user`, { method: 'POST', body: { email } });
      toast.show('Shared with ' + email, 'success');
      setEmail('');
    } catch (e) {
      toast.show(e instanceof ApiError ? e.message : 'Failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title="Share file" onClose={onClose}>
      <h4 className="title-sm" style={{ marginBottom: 12 }}>Public link</h4>
      {link ? (
        <div className="card-white" style={{ marginBottom: 16 }}>
          <div className="mono" style={{ wordBreak: 'break-all', fontSize: 12 }}>{link}</div>
          <button className="btn btn-secondary btn-sm" style={{ marginTop: 10 }} onClick={() => { navigator.clipboard.writeText(link); toast.show('Copied', 'success'); }}>Copy link</button>
        </div>
      ) : (
        <>
          <div className="row" style={{ gap: 10 }}>
            <input className="input" placeholder="Password (optional)" value={opts.password} onChange={(e) => setOpts({ ...opts, password: e.target.value })} />
            <input className="input" placeholder="Max uses" type="number" value={opts.max_uses} onChange={(e) => setOpts({ ...opts, max_uses: e.target.value })} style={{ maxWidth: 120 }} />
          </div>
          <label className="row caption" style={{ gap: 6, margin: '12px 0' }}>
            <input type="checkbox" checked={opts.allow_download} onChange={(e) => setOpts({ ...opts, allow_download: e.target.checked })} /> Allow download
          </label>
          <button className="btn btn-primary btn-block" onClick={createLink} disabled={busy}>Create link</button>
        </>
      )}
      <div className="divider" />
      <h4 className="title-sm" style={{ marginBottom: 12 }}>Share with a user</h4>
      <div className="row" style={{ gap: 10 }}>
        <input className="input" placeholder="user@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="btn btn-secondary" onClick={shareUser} disabled={busy || !email}>Share</button>
      </div>
    </Modal>
  );
}
