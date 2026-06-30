'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { Modal } from '@/components/Modal';
import { formatDate, renderCategory, type RenderInfo } from '@/lib/format';
import { Images } from 'lucide-react';

export default function GalleriesPage() {
  const toast = useToast();
  const [galleries, setGalleries] = useState<any[]>([]);
  const [create, setCreate] = useState(false);
  const [manage, setManage] = useState<any>(null);

  async function load() {
    const r = await api<{ galleries: any[] }>('/galleries');
    setGalleries(r.galleries);
  }
  useEffect(() => { load().catch(() => {}); }, []);

  return (
    <div>
      <div className="row between" style={{ marginBottom: 20 }}>
        <div><h1 className="display-md">Galleries</h1><p className="body-sm muted">Curated, optionally public collections of your images.</p></div>
        <button className="btn btn-primary" onClick={() => setCreate(true)}>New gallery</button>
      </div>

      {galleries.length === 0 ? (
        <div className="card center" style={{ padding: 48 }}><Images size={36} strokeWidth={1.25} style={{ color: 'var(--muted)' }} /><p className="body-sm muted" style={{ marginTop: 12 }}>No galleries yet.</p></div>
      ) : (
        <div className="grid grid-3">
          {galleries.map((g) => (
            <div key={g.id} className="card-white" style={{ cursor: 'pointer' }} onClick={() => setManage(g)}>
              <div className="row between"><h3 className="title-md">{g.title}</h3>{g.is_public ? <span className="badge badge-success">Public</span> : <span className="badge badge-soft">Private</span>}</div>
              <p className="body-sm muted" style={{ marginTop: 6 }}>/{g.slug} · {g.file_count} files</p>
              <p className="caption muted" style={{ marginTop: 8 }}>Created {formatDate(g.created_at)}</p>
            </div>
          ))}
        </div>
      )}

      {create && <CreateGallery onClose={() => setCreate(false)} onDone={() => { setCreate(false); load(); }} />}
      {manage && <ManageGallery gallery={manage} onClose={() => { setManage(null); load(); }} />}
    </div>
  );

  function CreateGallery({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
    const [form, setForm] = useState({ title: '', slug: '', description: '' });
    async function submit(e: React.FormEvent) {
      e.preventDefault();
      try {
        await api('/galleries', { method: 'POST', body: { title: form.title, slug: form.slug, description: form.description || undefined } });
        toast.show('Gallery created', 'success');
        onDone();
      } catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
    }
    return (
      <Modal title="New gallery" onClose={onClose}>
        <form onSubmit={submit}>
          <div className="field"><label className="label">Title</label><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></div>
          <div className="field"><label className="label">Slug</label><input className="input" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} placeholder="summer-2025" required /></div>
          <div className="field"><label className="label">Description</label><textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></div>
          <button className="btn btn-primary btn-block">Create</button>
        </form>
      </Modal>
    );
  }

  function ManageGallery({ gallery, onClose }: { gallery: any; onClose: () => void }) {
    const [detail, setDetail] = useState<any>(null);
    const [files, setFiles] = useState<any[]>([]);
    const [adding, setAdding] = useState(false);

    useEffect(() => {
      api<any>(`/galleries/${gallery.id}`).then((r) => { setDetail(r); }).catch(() => {});
      // Galleries are image-only: keep files the render descriptor marks as image.
      api<{ files: any[]; render: RenderInfo }>('/files', { query: { limit: 100 } })
        .then((r) => setFiles(r.files.filter((f) => renderCategory(f, r.render) === 'image')));
    }, [gallery.id]);

    async function togglePublic() {
      const ev = detail.gallery.is_public ? 'unpublish' : 'publish';
      try {
        const r = await api<any>(`/galleries/${gallery.id}/${ev}`, { method: 'POST', body: {} });
        toast.show(ev === 'publish' ? `Published: ${r.public_url}` : 'Unpublished', 'success');
        const d = await api<any>(`/galleries/${gallery.id}`);
        setDetail(d);
      } catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
    }

    async function addFile(id: string) {
      try {
        await api(`/galleries/${gallery.id}/files`, { method: 'POST', body: { file_ids: [id] } });
        const d = await api<any>(`/galleries/${gallery.id}`);
        setDetail(d);
        setAdding(false);
        toast.show('Added', 'success');
      } catch (e: any) { toast.show(e.message ?? 'Failed', 'error'); }
    }

    async function remove() {
      if (!confirm('Delete this gallery?')) return;
      await api(`/galleries/${gallery.id}`, { method: 'DELETE' });
      toast.show('Deleted', 'success');
      onClose();
    }

    return (
      <Modal title={gallery.title} onClose={onClose} wide>
        {!detail ? <div className="spinner" /> : (
          <>
            <div className="row between" style={{ marginBottom: 16 }}>
              <span className="badge badge-soft">/{detail.gallery.slug}</span>
              <div className="row" style={{ gap: 8 }}>
                <button className="btn btn-secondary btn-sm" onClick={togglePublic}>{detail.gallery.is_public ? 'Unpublish' : 'Publish'}</button>
                <button className="btn btn-secondary btn-sm" onClick={() => setAdding((a) => !a)}>Add image</button>
                <button className="btn btn-danger btn-sm" onClick={remove}>Delete</button>
              </div>
            </div>
            {adding && (
              <div className="card-white" style={{ marginBottom: 16, maxHeight: 200, overflow: 'auto' }}>
                {files.length === 0 ? <p className="body-sm muted">No renderable images available.</p> : files.map((f) => (
                  <div key={f.id} className="row between" style={{ padding: '6px 0' }}>
                    <span className="body-sm">{f.original_filename}</span>
                    <button className="btn btn-secondary btn-sm" onClick={() => addFile(f.id)}>Add</button>
                  </div>
                ))}
              </div>
            )}
            {detail.files.length === 0 ? <p className="body-sm muted">No images in this gallery yet.</p> : (
              <table className="table"><thead><tr><th>File</th><th>Position</th></tr></thead>
                <tbody>{detail.files.map((f: any) => (<tr key={f.file_id}><td>{f.original_filename}</td><td>{f.position}</td></tr>))}</tbody>
              </table>
            )}
          </>
        )}
      </Modal>
    );
  }
}
