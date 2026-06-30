'use client';

import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';

const values = [
  { title: 'You own what you buy', body: 'No subscriptions, no expiry, no dormant-account deletion. Pay once for a 5 GiB block and it’s yours — forever.' },
  { title: 'Transparency by default', body: 'An append-only audit trail means you can always see exactly what happened to your data, and when.' },
  { title: 'Privacy is structural', body: 'Our admins can’t read your files. That isn’t a policy promise — it’s how the system is built.' },
  { title: 'Developer-first', body: 'A clean REST API, a typed SDK and signed webhooks, all documented end to end.' },
];

const stats = [
  ['S$11', 'per 5 GiB block — one time'],
  ['1 GiB', 'free, forever, no card'],
  ['SHA-256', 'integrity on every blob'],
  ['0', 'subscriptions, ever'],
];

export default function AboutPage() {
  return (
    <MarketingShell
      eyebrow="About"
      title="Storage you buy once and own forever."
      subtitle="We started Vault because personal cloud storage had become a subscription treadmill. We think your files should outlast your willingness to keep paying rent on them."
      softHero
      actions={
        <>
          <Link href="/register" className="btn btn-primary">Get 1 GiB free</Link>
          <Link href="/contact" className="btn btn-secondary">Talk to us</Link>
        </>
      }
    >
      <div className="grid grid-4" style={{ marginBottom: 56 }}>
        {stats.map(([n, l]) => (
          <div key={l} className="card center">
            <div className="display-sm">{n}</div>
            <div className="caption muted" style={{ marginTop: 6 }}>{l}</div>
          </div>
        ))}
      </div>

      <div className="prose" style={{ maxWidth: 760, marginBottom: 56 }}>
        <h2>Why pay-once</h2>
        <p>Subscriptions make sense for software that keeps changing. Storage isn’t that — a gigabyte you saved last year shouldn’t cost you again this year. So we sell permanent capacity in 5 GiB blocks. Buy what you need, when you need it, and never lose access because a renewal lapsed.</p>
        <h2>How we keep the lights on</h2>
        <p>Content-addressed deduplication means we only store unique bytes once across the whole platform, which keeps real costs low enough that one-time pricing works. Referrals grant permanent bonus storage to both sides — growth that rewards our users instead of an ad budget.</p>
      </div>

      <h2 className="display-sm" style={{ marginBottom: 20 }}>What we value</h2>
      <div className="grid grid-2">
        {values.map((v) => (
          <div key={v.title} className="card-white">
            <h3 className="title-sm">{v.title}</h3>
            <p className="body-sm muted" style={{ marginTop: 6 }}>{v.body}</p>
          </div>
        ))}
      </div>
    </MarketingShell>
  );
}
