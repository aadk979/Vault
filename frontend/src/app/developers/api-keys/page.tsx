'use client';

import Link from 'next/link';
import { TopNav } from '@/components/TopNav';
import { Footer } from '@/components/Footer';
import { CodeBlock } from '@/components/CodeBlock';

const scopes = [
  ['files:read', 'List and read file metadata'],
  ['files:write', 'Upload and update files'],
  ['files:delete', 'Delete files'],
  ['files:download', 'Mint download links and fetch bytes'],
  ['shares:read', 'Read share links'],
  ['shares:write', 'Create and revoke share links'],
  ['galleries:read', 'Read galleries'],
  ['galleries:write', 'Create and edit galleries'],
  ['webhooks:write', 'Manage webhook endpoints'],
  ['storage:read', 'Read quota and usage'],
];

export default function ApiKeysDocs() {
  return (
    <>
      <TopNav />
      <header className="page-hero soft">
        <div className="container">
          <div className="eyebrow" style={{ marginBottom: 14 }}>Developers · API keys</div>
          <h1 className="display-lg">API keys</h1>
          <p className="body-md muted" style={{ marginTop: 16, maxWidth: 640, fontSize: 18 }}>
            Scoped, environment-bound keys with per-key rate limits and IP allowlists. The raw key is shown once at creation.
          </p>
        </div>
      </header>

      <main className="section" style={{ paddingTop: 48, paddingBottom: 96 }}>
        <div className="container doc-grid">
          <nav className="doc-nav">
            <div className="doc-nav-h">Guide</div>
            <a href="#create">Create a key</a>
            <a href="#environments">Environments</a>
            <a href="#scopes">Scopes</a>
            <a href="#using">Using a key</a>
            <a href="#security">Keeping keys safe</a>
            <a href="#revoke">Rotate &amp; revoke</a>
          </nav>

          <article className="prose">
            <h2 id="create">Create a key</h2>
            <p>Open <Link href="/app/developers">Developers → API keys</Link> in the dashboard, choose an environment and the scopes the key needs, and copy the secret immediately — it’s never displayed again.</p>
            <CodeBlock code="sk_live_…your-secret-key…" />
            <p>Only a short prefix is stored for display; the key itself is stored hashed, so support can never reveal it. Lose it and you rotate.</p>

            <h2 id="environments">Environments</h2>
            <p>Every key is bound to one environment:</p>
            <ul>
              <li><code>sk_test_…</code> — sandbox. Safe for experiments and CI.</li>
              <li><code>sk_live_…</code> — production. Operates on real data and quota.</li>
            </ul>
            <p>A key only ever sees data from its own environment, so test traffic can’t touch production.</p>

            <h2 id="scopes">Scopes</h2>
            <p>Grant the least privilege a key needs. A request outside a key’s scopes returns <code>403 FORBIDDEN</code>.</p>
            <table className="table" style={{ marginBottom: 16 }}>
              <thead><tr><th>Scope</th><th>Grants</th></tr></thead>
              <tbody>
                {scopes.map(([s, d]) => (
                  <tr key={s}><td><code>{s}</code></td><td>{d}</td></tr>
                ))}
              </tbody>
            </table>

            <h2 id="using">Using a key</h2>
            <p>Send the key as a Bearer token, or pass it to the SDK constructor.</p>
            <CodeBlock code={`curl https://api.example.com/storage/summary \\
  -H "Authorization: Bearer sk_live_xxx"

// SDK
const client = new StorageClient({ apiKey: process.env.STORAGE_KEY! });`} />

            <h2 id="security">Keeping keys safe</h2>
            <ul>
              <li>Never embed a <code>live</code> key in browser or mobile code — proxy through your backend.</li>
              <li>Load keys from environment variables or a secrets manager, not source control.</li>
              <li>Set an <strong>IP allowlist</strong> on server-side keys so a leaked key is useless elsewhere.</li>
              <li>Use a per-key <strong>rate limit</strong> to bound the blast radius of a runaway client.</li>
            </ul>

            <h2 id="revoke">Rotate &amp; revoke</h2>
            <p>Create the replacement first, deploy it, then revoke the old key from the dashboard. Revocation is immediate — in-flight requests with the old key start returning <code>401 UNAUTHORIZED</code>. The <code>last_used_at</code> timestamp helps you spot keys that are safe to retire.</p>

            <hr />
            <p className="muted">Authenticate every call in the <Link href="/developers/api">API reference</Link>, or jump into the <Link href="/developers/sdk">SDK guide</Link>.</p>
          </article>
        </div>
      </main>
      <Footer />
    </>
  );
}
