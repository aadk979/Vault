'use client';

import Link from 'next/link';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { TopNav } from '@/components/TopNav';
import { Footer } from '@/components/Footer';
import { CodeBlock } from '@/components/CodeBlock';
import { CopyReadme } from '@/components/CopyReadme';

const README = `# Server SDK — @platform/storage-server-sdk

Runs a small localhost service that exposes the full SDK over REST, so any language (Python, Go, Rust, Ruby, PHP…) can call 127.0.0.1 instead of porting a client. It's an SDK, not a service to deploy.

## Security (every request, fail any -> 403)
- Loopback only: binds 127.0.0.1, rejects non-loopback peers, ignores proxy headers.
- Host-header pinning: only loopback hostnames accepted (defeats DNS-rebinding).
- Gateway token: per-run 256-bit secret sent as X-Local-Token (constant-time compared).
Your sk_live_… key stays inside the bridge process; local callers use only the throwaway token.

## Run it
npm install @platform/storage-server-sdk

// bridge.ts
import { createBridge } from '@platform/storage-server-sdk';
const bridge = await createBridge({
  apiKey: process.env.STORAGE_API_KEY!,  // stays inside this process
  baseUrl: 'https://api.example.com',
  port: 7071,                            // omit for a random free port
});
console.log(bridge.url, bridge.token);   // token -> send as X-Local-Token
// bridge.close() when done.

STORAGE_API_KEY=sk_live_... npx tsx bridge.ts

createBridge options: apiKey (required), baseUrl, environment 'live'|'test', host (127.0.0.1 default, '::1' for IPv6), port (0 = random), token (auto if omitted), maxBodySize (default '256mb'). Returns { url, token, port, host, server, close() }.
CLI equivalent: STORAGE_API_KEY=… npx storage-server-sdk --port 7071

## Auth
Every request needs header X-Local-Token. GET /v1/health -> { ok: true, service: 'storage-server-sdk' }.

## Endpoints (each maps 1:1 to a TypeScript SDK method)
- GET    /v1/health
- POST   /v1/files/upload                  upload()   JSON { filename, mimeType, contentBase64, poolId? } OR raw bytes with ?filename=&mimeType=&poolId= -> { file, deduped }
- GET    /v1/files?sort=&dir=&mimeType=&poolId=&limit=   listFiles()   poolId lists every member's files in that pool
- GET    /v1/files/:id                     getFile()
- DELETE /v1/files/:id                     deleteFile() -> 204
- POST   /v1/files/:id/move                moveFile()   { poolId }  string -> into pool, null -> back to personal
- POST   /v1/files/:id/download-link       getDownloadLink()
- GET    /v1/files/:id/content[?as=base64] download()
- POST   /v1/files/:id/share/link          createShareLink()  { expiresAt, maxUses, password, allowDownload, label }
- GET    /v1/storage/summary               getStorageStatus() -> { quota_bytes, used_bytes, available_bytes, pct_used }
- POST   /v1/webhooks                       createWebhook()    { url, events, environment }

## Pool endpoints (shared storage)
- GET    /v1/pools                         listPools()
- POST   /v1/pools                         createPool()        { name }
- PATCH  /v1/pools/:id                     updatePool()        { name }
- DELETE /v1/pools/:id                     deletePool() -> 204
- GET    /v1/pools/:id/storage             getPoolStorage() -> { quota_bytes, used_bytes, available_bytes }
- GET    /v1/pools/:id/members             listPoolMembers()
- POST   /v1/pools/:id/members             invitePoolMember()  { email, quotaCapBytes? }
- POST   /v1/pools/:id/members/accept      acceptPoolInvite()
- DELETE /v1/pools/:id/members/:userId     removePoolMember() -> 204
- POST   /v1/pools/:id/grants              addPoolGrant()      { grantId }

## Error shape
All rejections (403 gate, 400/413 bad/oversized body, forwarded platform errors) share:
{ "error": { "code": "FORBIDDEN", "message": "Missing or invalid X-Local-Token." } }
`;

export default function ServerSdkDocs() {
  return (
    <>
      <TopNav />
      <header className="page-hero soft">
        <div className="container">
          <Link href="/developers/sdk" className="row" style={{ gap: 6, color: 'var(--muted)', fontSize: 14, marginBottom: 18 }}>
            <ArrowLeft size={15} /> All SDKs
          </Link>
          <div className="eyebrow" style={{ marginBottom: 14 }}>Developers · Server SDK</div>
          <h1 className="display-lg">Server SDK</h1>
          <p className="body-md muted" style={{ marginTop: 16, maxWidth: 660, fontSize: 18 }}>
            <code>@platform/storage-server-sdk</code> runs a small localhost service that exposes the full SDK over
            REST. Build in Python, Go, Rust, Ruby, PHP — any language — and call <code>127.0.0.1</code> instead of
            porting a client.
          </p>
          <CopyReadme markdown={README} />
        </div>
      </header>

      <main className="section" style={{ paddingTop: 48, paddingBottom: 96 }}>
        <div className="container doc-grid">
          <nav className="doc-nav">
            <div className="doc-nav-h">Guide</div>
            <a href="#why">Why a bridge</a>
            <a href="#security">How it’s secured</a>
            <a href="#run">Run it</a>
            <a href="#auth">Authenticate calls</a>
            <a href="#upload">Upload</a>
            <a href="#files">List, fetch &amp; download</a>
            <a href="#pools">Pools</a>
            <a href="#share">Share links</a>
            <a href="#storage">Storage status</a>
            <a href="#webhooks">Webhooks</a>
            <a href="#endpoints">Endpoint map</a>
            <a href="#errors">Error shape</a>
          </nav>

          <article className="prose">
            <h2 id="why">Why a bridge</h2>
            <p>
              The bridge holds your API key and speaks to the platform on your behalf. Your application never imports
              a client and never sees the key — it just makes HTTP requests to a service on its own machine. Use it
              whenever the <Link href="/developers/sdk/typescript">TypeScript SDK</Link> doesn’t fit your stack.
            </p>

            <h2 id="security">How it’s secured</h2>
            <p>The bridge accepts requests only from your machine. Three independent checks gate <strong>every</strong> request — failing any one returns <code>403</code>:</p>
            <ul>
              <li><strong>Loopback only.</strong> It binds to <code>127.0.0.1</code> and rejects any connection whose peer isn’t a loopback address. Nothing off-box can reach it, and proxy headers are ignored so the check can’t be spoofed.</li>
              <li><strong>Host-header pinning.</strong> Only loopback hostnames are accepted, defeating DNS-rebinding from a remote page.</li>
              <li><strong>Gateway token.</strong> A per-run 256-bit secret must be sent as <code>X-Local-Token</code> (constant-time compared) — blocking other local processes and browser CSRF.</li>
            </ul>
            <div className="card-elevated row" style={{ gap: 12, alignItems: 'flex-start', marginBottom: 22 }}>
              <ShieldCheck size={20} strokeWidth={1.7} style={{ color: 'var(--success)', flex: 'none', marginTop: 2 }} />
              <p className="body-sm muted" style={{ margin: 0 }}>
                Your <code>sk_live_…</code> key stays inside the bridge process. Local callers authenticate only with the
                throwaway gateway token, so a leaked token never exposes your real API key.
              </p>
            </div>

            <h2 id="run">Run it</h2>
            <p>
              It’s an SDK, not a separate service to deploy. Install it, then write a few lines that import the
              <code>createBridge</code> boot function and run them — that <em>is</em> the server.
            </p>
            <CodeBlock code="npm install @platform/storage-server-sdk" />
            <CodeBlock code={`// bridge.ts
import { createBridge } from '@platform/storage-server-sdk';

const bridge = await createBridge({
  apiKey: process.env.STORAGE_API_KEY!,   // stays inside this process
  baseUrl: 'https://api.example.com',
  port: 7071,                             // omit for a random free port
});

console.log(\`Bridge on \${bridge.url}\`);
console.log(\`Token:     \${bridge.token}\`);  // send as X-Local-Token
// bridge.close() when you're done.`} lang="bridge.ts" />
            <p>Run it with your API key in the environment — then point your app (in any language) at the printed URL:</p>
            <CodeBlock code={`STORAGE_API_KEY=sk_live_... npx tsx bridge.ts
# or compile once: tsc && STORAGE_API_KEY=sk_live_... node bridge.js`} />
            <p>
              <code>createBridge</code> options: <code>apiKey</code> (required), <code>baseUrl</code>,
              <code>environment&nbsp;'live'|'test'</code>, <code>host</code> (<code>127.0.0.1</code> default,
              <code>'::1'</code> for IPv6), <code>port</code> (0 = random free port), <code>token</code>
              (auto-generated if omitted), <code>maxBodySize</code> (default <code>'256mb'</code>). It returns
              <code>{`{ url, token, port, host, server, close() }`}</code>.
            </p>
            <p>
              Prefer not to write a file? The package also ships a <code>storage-server-sdk</code> CLI for the same thing:
              <code>STORAGE_API_KEY=… npx storage-server-sdk --port 7071</code>.
            </p>

            <h2 id="auth">Authenticate calls</h2>
            <p>Every request needs the <code>X-Local-Token</code> header. Responses use the platform error shape <code>{`{ error: { code, message, details? } }`}</code>.</p>
            <CodeBlock code={`import requests

B = "http://127.0.0.1:7071"
H = {"X-Local-Token": TOKEN}

requests.get(f"{B}/v1/health", headers=H).json()
# { "ok": true, "service": "storage-server-sdk" }`} lang="python" />

            <h2 id="upload">Upload</h2>
            <p>Two equivalent body forms, both preserving content-addressed dedup (no bytes re-sent on a hash hit).</p>
            <p><strong>JSON</strong> with a base64 body:</p>
            <CodeBlock code={`curl -X POST http://127.0.0.1:7071/v1/files/upload \\
  -H "X-Local-Token: $TOKEN" -H 'Content-Type: application/json' \\
  -d '{"filename":"a.txt","mimeType":"text/plain","contentBase64":"aGVsbG8="}'`} />
            <p><strong>Raw bytes</strong> (efficient for large files) with metadata in the query string:</p>
            <CodeBlock code={`curl -X POST "http://127.0.0.1:7071/v1/files/upload?filename=a.bin&mimeType=application/octet-stream" \\
  -H "X-Local-Token: $TOKEN" -H 'Content-Type: application/octet-stream' \\
  --data-binary @a.bin`} />
            <p>Both return <code>{`{ file, deduped }`}</code>. Add <code>poolId</code> (a JSON body field, or a <code>?poolId=</code> query param on the raw form) to upload into a <a href="#pools">shared pool</a> instead of your personal storage.</p>

            <h2 id="files">List, fetch &amp; download</h2>
            <CodeBlock code={`# List with filters (tags is comma-separated)
GET /v1/files?sort=uploaded_at&dir=desc&mimeType=application/pdf&limit=50

# List a pool's files (every member's)
GET /v1/files?poolId=POOL_ID

# Single file metadata
GET /v1/files/:id

# Download — raw bytes, or ?as=base64 for a JSON envelope
GET /v1/files/:id/content
GET /v1/files/:id/content?as=base64

# One-time download link metadata
POST /v1/files/:id/download-link

# Move into a pool ({ "poolId": null } moves it back to personal)
POST /v1/files/:id/move      { "poolId": "POOL_ID" }

# Delete  ->  204
DELETE /v1/files/:id`} />

            <h2 id="pools">Pools</h2>
            <p>
              Pools are shared storage spaces. Create one, invite members by email, and the whole team uploads into the
              same space — pool uploads draw on the pool’s shared quota, and listing a pool returns every member’s files.
              Upload and list go through the file endpoints above with <code>poolId</code>; these manage the pools and
              their members.
            </p>
            <CodeBlock code={`# Create a pool, then upload into it and read its shared quota
PID=$(curl -s -X POST http://127.0.0.1:7071/v1/pools \\
  -H "X-Local-Token: $TOKEN" -H 'Content-Type: application/json' \\
  -d '{"name":"Team assets"}' | jq -r .pool.id)

curl -X POST "http://127.0.0.1:7071/v1/files/upload?filename=a.bin&poolId=$PID" \\
  -H "X-Local-Token: $TOKEN" -H 'Content-Type: application/octet-stream' --data-binary @a.bin

curl "http://127.0.0.1:7071/v1/files?poolId=$PID"   -H "X-Local-Token: $TOKEN"
curl "http://127.0.0.1:7071/v1/pools/$PID/storage"  -H "X-Local-Token: $TOKEN"`} />
            <p>Invite, accept, and manage members:</p>
            <CodeBlock code={`POST   /v1/pools/:id/members          { "email": "teammate@example.com", "quotaCapBytes": 5368709120 }
POST   /v1/pools/:id/members/accept   # the invitee accepts
GET    /v1/pools/:id/members
DELETE /v1/pools/:id/members/:userId  # owner removes others; a member removes self
POST   /v1/pools/:id/grants           { "grantId": "GRANT_ID" }   # fund the pool from a personal grant`} />

            <h2 id="share">Share links</h2>
            <CodeBlock code={`POST /v1/files/:id/share/link
{
  "expiresAt": "2026-07-31T00:00:00Z",
  "maxUses": 5,
  "password": "secret",
  "allowDownload": true,
  "label": "Q3 report"
}`} />

            <h2 id="storage">Storage status</h2>
            <CodeBlock code={`GET /v1/storage/summary
# { quota_bytes, used_bytes, available_bytes, pct_used }`} />

            <h2 id="webhooks">Webhooks</h2>
            <CodeBlock code={`POST /v1/webhooks
{ "url": "https://me.com/hooks", "events": ["file.upload"], "environment": "live" }`} />

            <h2 id="endpoints">Endpoint map</h2>
            <p>Every endpoint maps one-to-one onto a <Link href="/developers/sdk/typescript">TypeScript SDK</Link> method.</p>
            <table className="table">
              <thead>
                <tr><th>Method &amp; path</th><th>SDK method</th></tr>
              </thead>
              <tbody>
                <tr><td><code>GET /v1/health</code></td><td>—</td></tr>
                <tr><td><code>POST /v1/files/upload</code></td><td><code>upload()</code> <span className="muted">· accepts <code>poolId</code></span></td></tr>
                <tr><td><code>GET /v1/files</code></td><td><code>listFiles()</code> <span className="muted">· accepts <code>poolId</code></span></td></tr>
                <tr><td><code>GET /v1/files/:id</code></td><td><code>getFile()</code></td></tr>
                <tr><td><code>DELETE /v1/files/:id</code></td><td><code>deleteFile()</code></td></tr>
                <tr><td><code>POST /v1/files/:id/move</code></td><td><code>moveFile()</code></td></tr>
                <tr><td><code>POST /v1/files/:id/download-link</code></td><td><code>getDownloadLink()</code></td></tr>
                <tr><td><code>GET /v1/files/:id/content</code></td><td><code>download()</code></td></tr>
                <tr><td><code>POST /v1/files/:id/share/link</code></td><td><code>createShareLink()</code></td></tr>
                <tr><td><code>GET /v1/storage/summary</code></td><td><code>getStorageStatus()</code></td></tr>
                <tr><td><code>GET /v1/pools</code></td><td><code>listPools()</code></td></tr>
                <tr><td><code>POST /v1/pools</code></td><td><code>createPool()</code></td></tr>
                <tr><td><code>PATCH /v1/pools/:id</code></td><td><code>updatePool()</code></td></tr>
                <tr><td><code>DELETE /v1/pools/:id</code></td><td><code>deletePool()</code></td></tr>
                <tr><td><code>GET /v1/pools/:id/storage</code></td><td><code>getPoolStorage()</code></td></tr>
                <tr><td><code>GET /v1/pools/:id/members</code></td><td><code>listPoolMembers()</code></td></tr>
                <tr><td><code>POST /v1/pools/:id/members</code></td><td><code>invitePoolMember()</code></td></tr>
                <tr><td><code>POST /v1/pools/:id/members/accept</code></td><td><code>acceptPoolInvite()</code></td></tr>
                <tr><td><code>DELETE /v1/pools/:id/members/:userId</code></td><td><code>removePoolMember()</code></td></tr>
                <tr><td><code>POST /v1/pools/:id/grants</code></td><td><code>addPoolGrant()</code></td></tr>
                <tr><td><code>POST /v1/webhooks</code></td><td><code>createWebhook()</code></td></tr>
              </tbody>
            </table>

            <h2 id="errors">Error shape</h2>
            <p>Bridge-level rejections (<code>403</code> from the localhost gate, <code>400</code>/<code>413</code> for bad or oversized bodies) and forwarded platform errors all share one envelope:</p>
            <CodeBlock code={`{ "error": { "code": "FORBIDDEN", "message": "Missing or invalid X-Local-Token." } }`} />

            <hr />
            <p className="muted">Building in TypeScript? Import the client directly with the <Link href="/developers/sdk/typescript">TypeScript SDK</Link>, or see the <Link href="/developers/api">REST API reference</Link>.</p>
          </article>
        </div>
      </main>
      <Footer />
    </>
  );
}
