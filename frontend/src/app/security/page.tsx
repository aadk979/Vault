'use client';

import Link from 'next/link';
import { MarketingShell } from '@/components/MarketingShell';
import { EyeOff, ShieldCheck, Lock, FileSearch, Server, KeyRound } from 'lucide-react';

const pillars = [
  { icon: EyeOff, title: 'No-knowledge admin model', body: 'Admins see metadata and integrity hashes — never your bytes. The admin role is not a database superuser; it cannot read or export user content.' },
  { icon: ShieldCheck, title: 'Row-level security', body: 'Every query is scoped to the authenticated user at the database level. Ownership and quota are enforced structurally, not by application trust.' },
  { icon: Lock, title: 'Optional client-side E2EE', body: 'Encrypt files in your browser before they ever leave your device. With E2EE on, the server stores ciphertext it can never decrypt.' },
  { icon: FileSearch, title: 'Append-only audit trail', body: 'Every upload, download and delete is written to an immutable, externally-anchored log you can read in full and export.' },
  { icon: Server, title: 'Content-addressed integrity', body: 'Each blob is identified by its SHA-256 hash. You can verify byte-identity locally, and tampering is detectable by design.' },
  { icon: KeyRound, title: 'Scoped credentials', body: 'API keys are least-privilege and environment-bound, with per-key rate limits and IP allowlists. Signed webhooks use HMAC-SHA256.' },
];

export default function SecurityPage() {
  return (
    <MarketingShell
      eyebrow="Security"
      title="Security that’s structural, not promised."
      subtitle="The platform is built so that the guarantees hold even against its own operators. Here’s exactly how."
      softHero
      actions={
        <>
          <Link href="/register" className="btn btn-primary">Create your vault</Link>
          <Link href="/contact" className="btn btn-secondary">Report a vulnerability</Link>
        </>
      }
    >
      <div className="grid grid-3" style={{ marginBottom: 56 }}>
        {pillars.map((p) => (
          <div key={p.title} className="card">
            <p.icon size={26} strokeWidth={1.5} />
            <h3 className="title-md" style={{ marginTop: 14 }}>{p.title}</h3>
            <p className="body-sm" style={{ marginTop: 8 }}>{p.body}</p>
          </div>
        ))}
      </div>

      <div className="prose" style={{ maxWidth: 760 }}>
        <h2>Data handling</h2>
        <p>Files are stored as content-addressed blobs with platform-side deduplication. Identical bytes are stored once, but access is always scoped per-user — dedup never leaks the existence of another user’s file. All traffic is served over HTTPS.</p>

        <h2>Encryption</h2>
        <p>Data is encrypted in transit (TLS) and at rest. For sensitive material, enable client-side end-to-end encryption: keys are derived in your browser and the server only ever receives ciphertext, so a full server compromise still cannot reveal your files.</p>

        <h2>Access &amp; audit</h2>
        <p>Authentication uses signed tokens; API access uses scoped keys (see <Link href="/developers/api-keys">API keys</Link>). Every meaningful action is recorded in an append-only audit log that is anchored externally, so the history cannot be silently rewritten — not even by an administrator.</p>

        <h2>Responsible disclosure</h2>
        <p>Found a security issue? We want to hear about it. Email <a href="mailto:security@vault.example">security@vault.example</a> with details and reproduction steps. We aim to acknowledge reports within two business days and will keep you updated through remediation. Please don’t publicly disclose until we’ve shipped a fix.</p>
      </div>
    </MarketingShell>
  );
}
