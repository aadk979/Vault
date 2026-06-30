'use client';

import Link from 'next/link';
import { TopNav } from '@/components/TopNav';
import { Footer } from '@/components/Footer';
import { Infinity, FileSearch, Fingerprint, Check, FileText, FileImage, FileArchive } from 'lucide-react';

const features = [
  { icon: Infinity, title: 'Pay once, keep forever', body: 'Buy 5 GiB blocks at S$11 each. No subscription, no expiry, no dormant-account deletion. Your storage is yours.' },
  { icon: FileSearch, title: 'Transparent audit trail', body: 'Every upload, download and delete is written to an append-only, externally-anchored audit log you can read in full.' },
  { icon: Fingerprint, title: 'Verifiable integrity', body: 'SHA-256 content addressing per blob. Verify byte-identity locally — and identical files are deduplicated platform-side.' },
];

const devFeatures = [
  { title: 'Scoped API keys', body: 'live / test environments, per-key rate limits, IP allowlists and granular scopes.' },
  { title: 'Signed webhooks', body: 'HMAC-SHA256 signatures, automatic retries with backoff, full delivery logs.' },
  { title: 'TypeScript SDK', body: 'upload(), download(), createShareLink(), createWebhook() — Node and browser.' },
  { title: 'On-the-fly transforms', body: 'Resize, recompress and reformat images via a single URL, cached automatically.' },
];

const tiers = [
  { name: 'Free', price: 'S$0', sub: 'forever', feats: ['1 GiB storage', 'All core features', 'Shareable links', 'Public galleries'], cta: 'Start free', featured: false },
  { name: '5 GiB block', price: 'S$11', sub: 'one-time', feats: ['+5 GiB per block', 'Buy any quantity', 'Never expires', 'Gift or transfer'], cta: 'Buy a block', featured: true },
  { name: 'Referral bonus', price: '+5 GiB', sub: 'per friend', feats: ['Both sides get 5 GiB', 'Permanent grant', 'Unlimited referrals', 'No catch'], cta: 'Get your code', featured: false },
];

export default function Home() {
  return (
    <>
      <TopNav />

      {/* Hero — white canvas, 7/5 split */}
      <section className="section">
        <div className="container split-75">
          <div>
            <span className="badge" style={{ marginBottom: 20 }}>
              <span className="link-accent">New</span> · Content-addressed dedup
            </span>
            <h1 className="display-xl">The storage you buy once and own forever.</h1>
            <p className="body-md" style={{ marginTop: 20, fontSize: 18, maxWidth: 520 }}>
              A pay-once personal cloud with a transparent audit trail, client-side encryption, and a developer-first API. No subscriptions. No surprises.
            </p>
            <div className="row" style={{ marginTop: 28, gap: 12 }}>
              <Link href="/register" className="btn btn-primary">Get 1 GiB free</Link>
              <Link href="/#developers" className="btn btn-secondary">Read the API</Link>
            </div>
          </div>
          <MockUploadCard />
        </div>
      </section>

      {/* Features — light gray cards, 3-up */}
      <section className="section" id="features" style={{ background: 'var(--surface-soft)' }}>
        <div className="container">
          <h2 className="display-lg" style={{ maxWidth: 640 }}>Your all-purpose personal cloud.</h2>
          <p className="body-md muted" style={{ marginTop: 12, marginBottom: 40 }}>Everything is enforced in the database — quota, ownership, and immutability are structural, not trust-based.</p>
          <div className="grid grid-3">
            {features.map((f) => (
              <div key={f.title} className="card">
                <f.icon size={28} strokeWidth={1.5} />
                <h3 className="title-md" style={{ marginTop: 16 }}>{f.title}</h3>
                <p className="body-md" style={{ marginTop: 8 }}>{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Developers — white with product-chrome card */}
      <section className="section" id="developers">
        <div className="container split-57">
          <div>
            <h2 className="display-lg">Developer-first by design.</h2>
            <p className="body-md muted" style={{ marginTop: 12 }}>Generate scoped keys, ship with the SDK, and listen for signed webhooks.</p>
            <div className="grid grid-2" style={{ marginTop: 28 }}>
              {devFeatures.map((d) => (
                <div key={d.title} className="card-elevated">
                  <h3 className="title-sm">{d.title}</h3>
                  <p className="body-sm" style={{ marginTop: 6 }}>{d.body}</p>
                </div>
              ))}
            </div>
          </div>
          <CodeCard />
        </div>
      </section>

      {/* Pricing — 3-up, featured dark tier */}
      <section className="section" id="pricing" style={{ background: 'var(--surface-soft)' }}>
        <div className="container">
          <h2 className="display-lg center">Simple, permanent pricing.</h2>
          <p className="body-md muted center" style={{ marginTop: 12, marginBottom: 40 }}>One-time payments. Quota never expires.</p>
          <div className="grid grid-3">
            {tiers.map((t) => (
              <div key={t.name} className={t.featured ? 'card-dark' : 'card-white'} style={{ padding: 32 }}>
                <div className="title-lg">{t.name}</div>
                <div style={{ marginTop: 12 }}>
                  <span className="display-sm" style={t.featured ? { color: 'var(--on-dark)' } : undefined}>{t.price}</span>{' '}
                  <span className={t.featured ? '' : 'muted'} style={t.featured ? { color: 'var(--on-dark-soft)' } : undefined}>{t.sub}</span>
                </div>
                <div className="stack" style={{ gap: 10, margin: '20px 0 24px' }}>
                  {t.feats.map((f) => (
                    <div key={f} className="row" style={{ gap: 8 }}>
                      <Check size={16} strokeWidth={2.5} style={{ flexShrink: 0, color: t.featured ? 'var(--badge-emerald)' : 'var(--success)' }} />
                      <span className="body-sm" style={t.featured ? { color: 'var(--on-dark-soft)' } : undefined}>{f}</span>
                    </div>
                  ))}
                </div>
                <Link href="/register" className={t.featured ? 'btn btn-secondary btn-block' : 'btn btn-primary btn-block'}>{t.cta}</Link>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Security band */}
      <section className="section" id="security">
        <div className="container">
          <div className="card" style={{ padding: 48, textAlign: 'center' }}>
            <h2 className="display-sm">No-knowledge admin model.</h2>
            <p className="body-md" style={{ marginTop: 12, maxWidth: 620, margin: '12px auto 0' }}>
              Admins see metadata and integrity hashes — never your bytes. Row-level security scopes every query to you, and the admin role is not a superuser. Optional client-side E2EE means the server can never read encrypted files at all.
            </p>
            <div className="row" style={{ justifyContent: 'center', marginTop: 24, gap: 12 }}>
              <Link href="/register" className="btn btn-primary">Create your vault</Link>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </>
  );
}

function MockUploadCard() {
  return (
    <div style={{ background: 'var(--canvas)', border: '1px solid var(--hairline)', borderRadius: 16, boxShadow: 'var(--shadow-2)', padding: 20 }}>
      <div className="row between" style={{ marginBottom: 16 }}>
        <div className="title-sm">My Vault</div>
        <span className="badge badge-soft">8.2 / 11 GiB</span>
      </div>
      <div className="progress" style={{ marginBottom: 16 }}><span style={{ width: '74%' }} /></div>
      {[
        { n: 'quarterly-report.pdf', s: '2.1 MiB', i: FileText },
        { n: 'mountains.jpg', s: '4.8 MiB', i: FileImage },
        { n: 'backup.zip', s: '512 MiB', i: FileArchive },
      ].map((r) => (
        <div key={r.n} className="row between" style={{ padding: '10px 0', borderBottom: '1px solid var(--hairline-soft)' }}>
          <div className="row" style={{ gap: 10 }}><r.i size={18} strokeWidth={1.5} /><span className="body-sm">{r.n}</span></div>
          <span className="caption muted">{r.s}</span>
        </div>
      ))}
      <button className="btn btn-primary btn-block" style={{ marginTop: 16 }}>Upload files</button>
    </div>
  );
}

function CodeCard() {
  return (
    <div style={{ background: 'var(--surface-dark)', borderRadius: 16, padding: 24, color: 'var(--on-dark-soft)', fontFamily: "'JetBrains Mono', monospace", fontSize: 13, lineHeight: 1.7 }}>
      <div style={{ color: 'var(--muted-soft)' }}># Upload with dedup + integrity</div>
      <div><span style={{ color: '#c4b5fd' }}>const</span> {'{ file }'} = <span style={{ color: '#93c5fd' }}>await</span> client.<span style={{ color: '#86efac' }}>upload</span>({'{'}</div>
      <div>{'  '}file, filename: <span style={{ color: '#fdba74' }}>'photo.jpg'</span>,</div>
      <div>{'}'});</div>
      <div style={{ marginTop: 10, color: 'var(--muted-soft)' }}># Create a signed share link</div>
      <div><span style={{ color: '#c4b5fd' }}>const</span> {'{ url }'} = <span style={{ color: '#93c5fd' }}>await</span> client.<span style={{ color: '#86efac' }}>createShareLink</span>(file.id, {'{'}</div>
      <div>{'  '}maxUses: <span style={{ color: '#fdba74' }}>5</span>, allowDownload: <span style={{ color: '#fdba74' }}>true</span>,</div>
      <div>{'}'});</div>
    </div>
  );
}
