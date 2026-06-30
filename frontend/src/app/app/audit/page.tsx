'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { SensitiveOnMobile } from '@/components/SensitiveOnMobile';
import { formatDateTime } from '@/lib/format';

export default function AuditPage() {
  const [events, setEvents] = useState<any[]>([]);
  const [cursor, setCursor] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  async function load(next?: any) {
    setLoading(true);
    const r = await api<any>('/audit', { query: { limit: 50, before: next?.before, cursor_id: next?.cursor_id } });
    setEvents((e) => (next ? [...e, ...r.events] : r.events));
    setCursor(r.next_cursor);
    setLoading(false);
  }
  useEffect(() => { load().catch(() => setLoading(false)); }, []);

  return (
    <SensitiveOnMobile title="Audit log">
      <h1 className="display-md" style={{ marginBottom: 4 }}>Audit log</h1>
      <p className="body-sm muted" style={{ marginBottom: 20 }}>Every action on your account, append-only and externally anchored.</p>
      <div className="card-white" style={{ padding: 0 }}>
        <table className="table">
          <thead><tr><th>Event</th><th>Actor</th><th>File</th><th>When</th></tr></thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id}>
                <td><span className="badge badge-soft">{e.event_type}</span></td>
                <td>{e.actor_type}</td>
                <td>{e.file_name ?? '—'}</td>
                <td>{formatDateTime(e.created_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {events.length === 0 && !loading && <p className="body-sm muted" style={{ padding: 16 }}>No events yet.</p>}
      </div>
      {cursor && <button className="btn btn-secondary" style={{ marginTop: 16 }} onClick={() => load(cursor)} disabled={loading}>{loading ? 'Loading…' : 'Load more'}</button>}
    </SensitiveOnMobile>
  );
}
