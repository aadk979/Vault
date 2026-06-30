'use client';

import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';
import { CodeBlock } from '@/components/CodeBlock';
import { Terminal, Package, Webhook, KeyRound, ArrowRight } from 'lucide-react';

const cards = [
  { href: '/developers/api', icon: Terminal, title: 'REST API', body: 'Every endpoint, authentication, pagination, errors and rate limits.' },
  { href: '/developers/sdk', icon: Package, title: 'SDKs', body: 'Native TypeScript client, or a localhost REST bridge that brings the SDK to any language.' },
  { href: '/developers/webhooks', icon: Webhook, title: 'Webhooks', body: 'Signed (HMAC-SHA256) events with retries and full delivery logs.' },
  { href: '/developers/api-keys', icon: KeyRound, title: 'API keys', body: 'Scoped live/test keys with rate limits and IP allowlists.' },
];

export default function DevelopersHub() {
  return (
    <MarketingShell
      eyebrow="Developers"
      title="Build on a storage platform that gets out of your way."
      subtitle="Scoped API keys, a typed SDK, signed webhooks and on-the-fly image transforms — documented end to end."
      actions={
        <>
          <Link href="/developers/api" className="btn btn-primary">API reference</Link>
          <Link href="/register" className="btn btn-secondary">Get an API key</Link>
        </>
      }
    >
      <div className="grid grid-2" style={{ marginBottom: 48 }}>
        {cards.map((c) => (
          <Link key={c.href} href={c.href} className="card-elevated" style={{ display: 'block' }}>
            <div className="row between">
              <c.icon size={24} strokeWidth={1.6} />
              <ArrowRight size={18} className="muted" />
            </div>
            <h3 className="title-md" style={{ marginTop: 16 }}>{c.title}</h3>
            <p className="body-sm muted" style={{ marginTop: 6 }}>{c.body}</p>
          </Link>
        ))}
      </div>

      <h2 className="display-sm" style={{ marginBottom: 16 }}>Quickstart</h2>
      <p className="body-md muted" style={{ marginBottom: 20, maxWidth: 640 }}>
        Install the SDK, create a scoped key in the dashboard, and upload your first file with content-addressed dedup.
      </p>
      <CodeBlock
        code={`npm install @platform/storage-sdk

import { StorageClient } from '@platform/storage-sdk';

const client = new StorageClient({ apiKey: process.env.STORAGE_KEY! });

const { file, deduped } = await client.upload({
  file: bytes,
  filename: 'photo.jpg',
  mimeType: 'image/jpeg',
});

console.log(file.id, deduped);`}
      />
    </MarketingShell>
  );
}
