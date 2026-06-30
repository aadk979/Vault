'use client';

import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';
import { Files, Images, Share2, Users, FileText, FileImage, FileArchive, Lock, Eye, Clock } from 'lucide-react';

const sections = [
  {
    id: 'files',
    icon: Files,
    eyebrow: 'Files',
    title: 'A file manager built on content-addressed storage.',
    body: 'Upload anything. Every blob is hashed with SHA-256 and deduplicated platform-side, so an identical file never costs you quota twice. Organize with nested folders and tags, sort by name, size, type or date, and full-text search across your whole vault.',
    points: [
      'Drag-and-drop uploads with live progress and resumable parts',
      'Nested folders, colored tags and saved filters',
      'SHA-256 integrity you can verify locally byte-for-byte',
      'Optional client-side E2EE — the server never sees your bytes',
    ],
    art: <MockFiles />,
  },
  {
    id: 'galleries',
    icon: Images,
    eyebrow: 'Galleries',
    title: 'Turn a folder of images into a public gallery.',
    body: 'Publish a curated, mobile-friendly gallery from any set of renderable files. Pick a cover, reorder by drag, and share one link — with on-the-fly thumbnails and image transforms served from cache.',
    points: [
      'On-the-fly resize, recompress and reformat via a single URL',
      'Public or unlisted, with optional password',
      'Automatic responsive thumbnails, cached at the edge',
      'No account needed for viewers',
    ],
    flip: true,
    art: <MockGallery />,
  },
  {
    id: 'sharing',
    icon: Share2,
    eyebrow: 'Sharing',
    title: 'Signed share links with real controls.',
    body: 'Generate a link for any file in one click. Set an expiry, cap the number of uses, require a password, and decide whether viewers can download or only preview. Every access is written to your audit log.',
    points: [
      'Expiry dates and max-use limits',
      'Password protection and download toggle',
      'One-time download links for sensitive files',
      'Revoke instantly — links die the moment you say so',
    ],
    art: <MockShare />,
  },
  {
    id: 'pools',
    icon: Users,
    eyebrow: 'Pools',
    title: 'Pool storage with people you trust.',
    body: 'Create a shared pool, invite members, and contribute quota toward a common space. Great for families and small teams who want one place for shared files without anyone losing ownership of what they brought.',
    points: [
      'Combine purchased blocks into a shared quota',
      'Per-member roles and contribution tracking',
      'Shared folders with the same audit trail',
      'Leave any time and keep your own quota',
    ],
    flip: true,
    art: <MockPools />,
  },
];

export default function ProductPage() {
  return (
    <MarketingShell
      eyebrow="Product"
      title="Everything your personal cloud should do — and nothing it shouldn't."
      subtitle="Files, galleries, sharing and pools, all enforced in the database. Quota, ownership and immutability are structural, not trust-based."
      actions={
        <>
          <Link href="/register" className="btn btn-primary">Get 1 GiB free</Link>
          <Link href="/docs" className="btn btn-secondary">Read the docs</Link>
        </>
      }
    >
      {sections.map((s) => (
        <section key={s.id} id={s.id} className={`feature-row${s.flip ? ' flip' : ''}`}>
          <div>
            <div className="row" style={{ gap: 10, marginBottom: 14 }}>
              <s.icon size={22} strokeWidth={1.6} />
              <span className="eyebrow">{s.eyebrow}</span>
            </div>
            <h2 className="display-sm" style={{ marginBottom: 14 }}>{s.title}</h2>
            <p className="body-md muted" style={{ marginBottom: 18 }}>{s.body}</p>
            <ul className="stack" style={{ gap: 10, listStyle: 'none', padding: 0, margin: 0 }}>
              {s.points.map((p) => (
                <li key={p} className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
                  <span style={{ color: 'var(--success)', marginTop: 2 }}>✓</span>
                  <span className="body-sm">{p}</span>
                </li>
              ))}
            </ul>
          </div>
          <div className="feature-art">{s.art}</div>
        </section>
      ))}

      <div className="card center" style={{ padding: 56, marginTop: 56 }}>
        <h2 className="display-sm">Start with a free gigabyte.</h2>
        <p className="body-md muted" style={{ marginTop: 12, maxWidth: 520, margin: '12px auto 0' }}>
          No subscription, no card required. Add 5 GiB blocks whenever you need more — they never expire.
        </p>
        <div className="row" style={{ justifyContent: 'center', marginTop: 24, gap: 12 }}>
          <Link href="/register" className="btn btn-primary">Create your vault</Link>
          <Link href="/#pricing" className="btn btn-secondary">See pricing</Link>
        </div>
      </div>
    </MarketingShell>
  );
}

function MockFiles() {
  return (
    <div style={{ width: '100%', padding: 24 }}>
      {[
        { n: 'quarterly-report.pdf', s: '2.1 MiB', i: FileText },
        { n: 'mountains.jpg', s: '4.8 MiB', i: FileImage },
        { n: 'backup.zip', s: '512 MiB', i: FileArchive },
      ].map((r) => (
        <div key={r.n} className="row between" style={{ padding: '12px 0', borderBottom: '1px solid var(--hairline)' }}>
          <div className="row" style={{ gap: 10 }}><r.i size={18} strokeWidth={1.5} /><span className="body-sm" style={{ color: 'var(--ink)' }}>{r.n}</span></div>
          <span className="caption muted">{r.s}</span>
        </div>
      ))}
    </div>
  );
}

function MockGallery() {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, padding: 24, width: '100%' }}>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} style={{ aspectRatio: '1', borderRadius: 8, background: `linear-gradient(135deg, var(--badge-violet), var(--brand-accent))`, opacity: 0.18 + i * 0.12 }} />
      ))}
    </div>
  );
}

function MockShare() {
  return (
    <div style={{ width: '100%', padding: 24 }}>
      <div className="card-white" style={{ textAlign: 'left' }}>
        <div className="row" style={{ gap: 8, marginBottom: 12 }}><Share2 size={16} /><span className="title-sm">Share “mountains.jpg”</span></div>
        <div className="row between" style={{ marginBottom: 8 }}><span className="body-sm"><Clock size={14} style={{ verticalAlign: -2 }} /> Expires</span><span className="caption muted">in 7 days</span></div>
        <div className="row between" style={{ marginBottom: 8 }}><span className="body-sm"><Lock size={14} style={{ verticalAlign: -2 }} /> Password</span><span className="caption muted">on</span></div>
        <div className="row between"><span className="body-sm"><Eye size={14} style={{ verticalAlign: -2 }} /> Downloads</span><span className="caption muted">5 max</span></div>
      </div>
    </div>
  );
}

function MockPools() {
  return (
    <div style={{ width: '100%', padding: 24 }}>
      <div className="row between" style={{ marginBottom: 12 }}><span className="title-sm">Family pool</span><span className="badge badge-soft">28 / 40 GiB</span></div>
      <div className="progress" style={{ marginBottom: 16 }}><span style={{ width: '70%' }} /></div>
      {['Alex', 'Sam', 'Jordan'].map((m, i) => (
        <div key={m} className="row between" style={{ padding: '8px 0' }}>
          <div className="row" style={{ gap: 10 }}><span className="avatar">{m[0]}</span><span className="body-sm" style={{ color: 'var(--ink)' }}>{m}</span></div>
          <span className="caption muted">+{[20, 10, 10][i]} GiB</span>
        </div>
      ))}
    </div>
  );
}
