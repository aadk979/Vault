'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useToast } from '@/components/Toast';
import { FileIcon } from '@/components/FileIcon';
import { formatBytes, formatDate } from '@/lib/format';
import { Handshake } from 'lucide-react';

export default function SharedPage() {
  const toast = useToast();
  const [files, setFiles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ files: any[] }>('/files/shared-with-me')
      .then((r) => setFiles(r.files))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function download(fileId: string) {
    try {
      const r = await api<any>(`/files/${fileId}/download-link`, { method: 'POST', body: {} });
      window.open(r.url, '_blank');
    } catch (e: any) {
      toast.show(e.message ?? 'Failed', 'error');
    }
  }

  return (
    <div>
      <h1 className="display-md" style={{ marginBottom: 4 }}>Shared with me</h1>
      <p className="body-sm muted" style={{ marginBottom: 20 }}>Files other users have shared with you (read-only).</p>
      {loading ? <div className="spinner" /> : files.length === 0 ? (
        <div className="card center" style={{ padding: 48 }}><Handshake size={36} strokeWidth={1.25} style={{ color: 'var(--muted)' }} /><p className="body-sm muted" style={{ marginTop: 12 }}>Nothing shared with you yet.</p></div>
      ) : (
        <div className="card-white" style={{ padding: 0 }}>
          <table className="table">
            <thead><tr><th>File</th><th>Owner</th><th>Size</th><th>Shared</th><th></th></tr></thead>
            <tbody>
              {files.map((f) => (
                <tr key={f.share_id}>
                  <td><span className="row" style={{ gap: 8 }}><FileIcon mime={f.mime_type} size={18} />{f.original_filename}</span></td>
                  <td>{f.owner_name ?? '—'}</td>
                  <td>{formatBytes(f.size_bytes)}</td>
                  <td>{formatDate(f.created_at)}</td>
                  <td><button className="btn btn-secondary btn-sm" onClick={() => download(f.file_id)}>Download</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
