'use client';

import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';

type Tag = 'New' | 'Improved' | 'Fixed';
const tagClass: Record<Tag, string> = { New: 'badge-success', Improved: 'badge', Fixed: 'badge-soft' };

const entries: { date: string; version: string; items: { tag: Tag; text: string }[] }[] = [
  {
    date: '28 Jun 2026',
    version: 'v1.4',
    items: [
      { tag: 'New', text: 'Storage pools — combine purchased blocks and share quota with people you trust.' },
      { tag: 'New', text: 'On-the-fly image transforms (resize, recompress, reformat) via a single cached URL.' },
      { tag: 'Improved', text: 'Faster dedup checks on upload init for large libraries.' },
    ],
  },
  {
    date: '10 Jun 2026',
    version: 'v1.3',
    items: [
      { tag: 'New', text: 'Public galleries with cover selection and drag-to-reorder.' },
      { tag: 'Improved', text: 'Share links now support password protection and a download toggle.' },
      { tag: 'Fixed', text: 'Audit log export occasionally truncated very large date ranges.' },
    ],
  },
  {
    date: '21 May 2026',
    version: 'v1.2',
    items: [
      { tag: 'New', text: 'TypeScript SDK 1.0 — typed client for Node 20+ and browsers.' },
      { tag: 'New', text: 'Signed webhooks (HMAC-SHA256) with retries and delivery logs.' },
      { tag: 'Improved', text: 'Per-key rate limits and IP allowlists for API keys.' },
    ],
  },
  {
    date: '06 May 2026',
    version: 'v1.1',
    items: [
      { tag: 'New', text: 'Client-side end-to-end encryption for sensitive files.' },
      { tag: 'Fixed', text: 'Quota occasionally counted deduplicated bytes twice.' },
    ],
  },
];

export default function ChangelogPage() {
  return (
    <MarketingShell
      eyebrow="Changelog"
      title="What’s new"
      subtitle="Product updates, improvements and fixes. Subscribe to the payment.succeeded and other events via webhooks to track platform changes programmatically."
      softHero
    >
      <div className="stack" style={{ gap: 40, maxWidth: 760 }}>
        {entries.map((e) => (
          <div key={e.version} className="row" style={{ alignItems: 'flex-start', gap: 32 }}>
            <div style={{ minWidth: 120, flex: 'none' }}>
              <div className="title-sm">{e.version}</div>
              <div className="caption muted" style={{ marginTop: 4 }}>{e.date}</div>
            </div>
            <div className="card-white" style={{ flex: 1 }}>
              <div className="stack" style={{ gap: 12 }}>
                {e.items.map((it, i) => (
                  <div key={i} className="row" style={{ gap: 12, alignItems: 'flex-start' }}>
                    <span className={`badge ${tagClass[it.tag]}`} style={{ flex: 'none' }}>{it.tag}</span>
                    <span className="body-sm">{it.text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      <p className="body-sm muted" style={{ marginTop: 40 }}>
        Read the docs for any of these features in the <Link href="/docs">documentation</Link>.
      </p>
    </MarketingShell>
  );
}
