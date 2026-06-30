'use client';

import { useEffect, useState, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api';
import { TopNav } from '@/components/TopNav';
import { ImageOff } from 'lucide-react';

function Inner() {
  const params = useSearchParams();
  const slug = params.get('s') ?? '';
  const [data, setData] = useState<any>(null);
  const [password, setPassword] = useState('');
  const [needsPw, setNeedsPw] = useState(false);
  const [error, setError] = useState('');

  async function load(pw?: string) {
    try {
      const r = await api<any>(`/g/${slug}`, { auth: false, query: pw ? { password: pw } : undefined });
      if (r.password_required) { setNeedsPw(true); return; }
      setData(r);
      setNeedsPw(false);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Gallery not found');
    }
  }
  useEffect(() => { if (slug) load(); /* eslint-disable-next-line */ }, [slug]);

  if (error) return <div className="container section center"><ImageOff size={40} strokeWidth={1.25} style={{ color: 'var(--muted)' }} /><h2 className="title-lg" style={{ marginTop: 12 }}>{error}</h2></div>;
  if (needsPw) return (
    <div className="container section" style={{ maxWidth: 400 }}>
      <div className="card"><h2 className="title-lg" style={{ marginBottom: 12 }}>Password required</h2>
        <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button className="btn btn-primary btn-block" style={{ marginTop: 12 }} onClick={() => load(password)}>Unlock</button>
      </div>
    </div>
  );
  if (!data) return <div className="container section"><div className="spinner" /></div>;

  return (
    <div className="container section">
      <h1 className="display-md">{data.gallery.title}</h1>
      {data.gallery.description && <p className="body-md muted" style={{ marginTop: 8, marginBottom: 24 }}>{data.gallery.description}</p>}
      <div className="tile-grid">
        {data.files.map((f: any) => (
          <div key={f.file_id} className="file-tile">
            <div className="file-thumb"><img src={f.image_url} alt={f.caption ?? ''} /></div>
            {f.caption && <div className="file-tile-body"><span className="caption muted">{f.caption}</span></div>}
          </div>
        ))}
      </div>
      {data.files.length === 0 && <p className="body-sm muted">This gallery has no images.</p>}
    </div>
  );
}

export default function GalleryPage() {
  return (
    <>
      <TopNav />
      <Suspense fallback={<div className="container section"><div className="spinner" /></div>}><Inner /></Suspense>
    </>
  );
}
