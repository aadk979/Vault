'use client';

import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';
import { CodeBlock } from '@/components/CodeBlock';
import { Rocket, Terminal, Package, Webhook, KeyRound, Files, Images, Share2, Users, Shield, ArrowRight } from 'lucide-react';

const groups = [
  {
    h: 'Get started',
    cards: [
      { href: '/register', icon: Rocket, title: 'Quickstart', body: 'Create a vault, get a free GiB, and upload your first file.' },
      { href: '/developers/api-keys', icon: KeyRound, title: 'Create an API key', body: 'Scoped live/test keys for the SDK and REST API.' },
    ],
  },
  {
    h: 'Product guides',
    cards: [
      { href: '/product#files', icon: Files, title: 'Files & folders', body: 'Uploads, dedup, tags, search and integrity.' },
      { href: '/product#galleries', icon: Images, title: 'Galleries', body: 'Publish image galleries with on-the-fly transforms.' },
      { href: '/product#sharing', icon: Share2, title: 'Sharing', body: 'Signed links with expiry, passwords and limits.' },
      { href: '/product#pools', icon: Users, title: 'Pools', body: 'Share quota with people you trust.' },
    ],
  },
  {
    h: 'Developers',
    cards: [
      { href: '/developers/api', icon: Terminal, title: 'REST API', body: 'Endpoints, auth, errors, pagination, rate limits.' },
      { href: '/developers/sdk', icon: Package, title: 'SDKs', body: 'Native TypeScript client, or a localhost REST bridge for any language.' },
      { href: '/developers/webhooks', icon: Webhook, title: 'Webhooks', body: 'Signed events with retries and delivery logs.' },
      { href: '/security', icon: Shield, title: 'Security model', body: 'No-knowledge admin, RLS, and optional E2EE.' },
    ],
  },
];

export default function DocsHub() {
  return (
    <MarketingShell
      eyebrow="Documentation"
      title="Everything you need to build on Vault."
      subtitle="Guides for the product and a complete developer reference for the API, SDK and webhooks."
      actions={
        <>
          <Link href="/developers/api" className="btn btn-primary">API reference</Link>
          <Link href="/support" className="btn btn-secondary">Get help</Link>
        </>
      }
    >
      <div className="card-dark" style={{ marginBottom: 56, padding: 32 }}>
        <div className="title-md" style={{ color: 'var(--on-dark)', marginBottom: 6 }}>60-second quickstart</div>
        <p className="body-sm" style={{ color: 'var(--on-dark-soft)', marginBottom: 16 }}>Install the SDK and upload a file.</p>
        <CodeBlock code={`npm install @platform/storage-sdk

import { StorageClient } from '@platform/storage-sdk';
const client = new StorageClient({ apiKey: process.env.STORAGE_KEY! });

await client.upload({ file: bytes, filename: 'photo.jpg' });`} />
      </div>

      {groups.map((g) => (
        <section key={g.h} style={{ marginBottom: 48 }}>
          <h2 className="display-sm" style={{ marginBottom: 20 }}>{g.h}</h2>
          <div className="grid grid-2">
            {g.cards.map((c) => (
              <Link key={c.href} href={c.href} className="card-elevated" style={{ display: 'block' }}>
                <div className="row between">
                  <c.icon size={22} strokeWidth={1.6} />
                  <ArrowRight size={18} className="muted" />
                </div>
                <h3 className="title-sm" style={{ marginTop: 14 }}>{c.title}</h3>
                <p className="body-sm muted" style={{ marginTop: 6 }}>{c.body}</p>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </MarketingShell>
  );
}
