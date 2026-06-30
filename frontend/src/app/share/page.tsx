'use client';

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { TopNav } from '@/components/TopNav';
import { FileIcon } from '@/components/FileIcon';
import { formatBytes } from '@/lib/format';
import { Unlink } from 'lucide-react';

function Inner() {
  const params = useSearchParams();
  const token = params.get('t') ?? '';
  const [state, setState] = useState<'loading' | 'password' | 'ready' | 'error'>('loading');
  const [password, setPassword] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  async function access(pw?: string) {
    try {
      const r = await api<any>(`/s/${token}/access`, { auth: false, method: 'POST', body: { password: pw } });
      setData(r);
      setState('ready');
    } catch (e) {
      if (e instanceof ApiError && e.code === 'WRONG_PASSWORD') { setState('password'); setError('Incorrect password'); }
      else { setError(e instanceof ApiError ? e.message : 'Link unavailable'); setState('error'); }
    }
  }

  useEffect(() => {
    if (!token) { setState('error'); setError('Missing token'); return; }
    api<any>(`/s/${token}`, { auth: false })
      .then((r) => { if (r.password_required) setState('password'); else access(); })
      .catch((e) => { setError(e instanceof ApiError ? e.message : 'Link unavailable'); setState('error'); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div className="container section" style={{ maxWidth: 640 }}>
      {state === 'loading' && <div className="spinner" />}
      {state === 'error' && <div className="card center" style={{ padding: 48 }}><Unlink size={40} strokeWidth={1.25} style={{ color: 'var(--muted)' }} /><h2 className="title-lg" style={{ marginTop: 12 }}>{error}</h2></div>}
      {state === 'password' && (
        <div className="card" style={{ maxWidth: 400, margin: '0 auto' }}>
          <h2 className="title-lg" style={{ marginBottom: 12 }}>Password required</h2>
          <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Enter password" />
          {error && <div className="error-text">{error}</div>}
          <button className="btn btn-primary btn-block" style={{ marginTop: 12 }} onClick={() => access(password)}>Unlock</button>
        </div>
      )}
      {state === 'ready' && data && (
        <div className="card-white">
          {data.content_url && <img src={data.content_url} alt="" style={{ width: '100%', borderRadius: 12, marginBottom: 16, maxHeight: 400, objectFit: 'contain', background: 'var(--surface-card)' }} />}
          <div className="row" style={{ gap: 12 }}>
            <FileIcon mime={data.file.mime_type} size={32} />
            <div className="grow">
              <h2 className="title-md">{data.file.filename}</h2>
              <p className="caption muted">{formatBytes(data.file.size_bytes)} · shared by {data.file.uploader_name ?? 'a user'}</p>
            </div>
          </div>
          {data.allow_download && data.download_url && (
            <a className="btn btn-primary btn-block" style={{ marginTop: 16 }} href={data.download_url} target="_blank" rel="noreferrer">Download</a>
          )}
        </div>
      )}
    </div>
  );
}

export default function SharePage() {
  return (
    <>
      <TopNav />
      <Suspense fallback={<div className="container section"><div className="spinner" /></div>}><Inner /></Suspense>
    </>
  );
}
