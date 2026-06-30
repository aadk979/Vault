'use client';

import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';

const systems = [
  ['API', 'ok'],
  ['Uploads & downloads', 'ok'],
  ['Image transforms', 'ok'],
  ['Webhooks', 'ok'],
  ['Dashboard', 'ok'],
  ['Payments', 'ok'],
] as const;

const history = [
  { date: '24 Jun 2026', title: 'Elevated webhook delivery latency', status: 'Resolved', body: 'A queue backlog delayed some webhook deliveries by up to 4 minutes for ~30 minutes. Deliveries were retried automatically; no events were lost.' },
  { date: '02 Jun 2026', title: 'Scheduled maintenance', status: 'Completed', body: 'Database failover drill completed with no customer impact.' },
];

const label = { ok: 'Operational', degraded: 'Degraded', down: 'Outage' } as const;

export default function StatusPage() {
  return (
    <MarketingShell
      eyebrow="Status"
      title="System status"
      subtitle="Live operational status for every part of the platform. Subscribe via the API or webhooks for programmatic alerts."
      softHero
    >
      <div className="card-white" style={{ padding: 0, marginBottom: 40 }}>
        <div className="row between" style={{ padding: '20px 24px', borderBottom: '1px solid var(--hairline)' }}>
          <div className="row" style={{ gap: 12 }}>
            <span className="status-dot status-ok" />
            <span className="title-md">All systems operational</span>
          </div>
          <span className="caption muted">Updated just now</span>
        </div>
        {systems.map(([name, s]) => (
          <div key={name} className="row between" style={{ padding: '16px 24px', borderBottom: '1px solid var(--hairline-soft)' }}>
            <span className="body-sm" style={{ color: 'var(--ink)' }}>{name}</span>
            <span className="row" style={{ gap: 8 }}>
              <span className={`status-dot status-${s}`} />
              <span className="caption muted">{label[s]}</span>
            </span>
          </div>
        ))}
      </div>

      <h2 className="display-sm" style={{ marginBottom: 8 }}>90-day uptime</h2>
      <p className="body-sm muted" style={{ marginBottom: 20 }}>99.98% across all systems.</p>
      <div className="row" style={{ gap: 3, flexWrap: 'wrap', marginBottom: 56 }}>
        {Array.from({ length: 90 }).map((_, i) => (
          <span key={i} style={{ width: 6, height: 28, borderRadius: 2, background: i === 24 ? 'var(--warning)' : 'var(--success)', opacity: 0.85 }} title={`Day ${90 - i}`} />
        ))}
      </div>

      <h2 className="display-sm" style={{ marginBottom: 20 }}>Incident history</h2>
      <div className="stack">
        {history.map((h) => (
          <div key={h.title} className="card-white">
            <div className="row between">
              <div className="title-sm">{h.title}</div>
              <span className="badge badge-success">{h.status}</span>
            </div>
            <div className="caption muted" style={{ margin: '6px 0 10px' }}>{h.date}</div>
            <p className="body-sm muted">{h.body}</p>
          </div>
        ))}
      </div>

      <p className="body-sm muted" style={{ marginTop: 32 }}>
        Building an alerting integration? Subscribe to platform events in the <Link href="/developers/webhooks">webhooks guide</Link>.
      </p>
    </MarketingShell>
  );
}
