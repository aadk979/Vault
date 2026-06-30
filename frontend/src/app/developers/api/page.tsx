'use client';

import Link from 'next/link';
import { TopNav } from '@/components/TopNav';
import { Footer } from '@/components/Footer';
import { CodeBlock } from '@/components/CodeBlock';
import { CopyReadme } from '@/components/CopyReadme';

const README = `# REST API reference

Resource-oriented JSON API over HTTPS. Authenticate with a scoped API key.

## Base URL
https://api.example.com  (SDK defaults to http://localhost:3000 in dev; set baseUrl for prod)

## Authentication
Bearer token. Keys are scoped and environment-bound (sk_live_… / sk_test_…). Never expose a live key client-side.
curl https://api.example.com/files -H "Authorization: Bearer sk_live_xxx"
Missing scope -> 403 FORBIDDEN.

## Errors
Standard HTTP status codes. Envelope: { "error": { "code", "message", "details"? } }
- 400 VALIDATION_ERROR  malformed or missing parameters
- 401 UNAUTHORIZED       missing or invalid API key
- 403 FORBIDDEN          key lacks the required scope
- 404 NOT_FOUND          resource doesn't exist or isn't yours
- 409 QUOTA_EXCEEDED     upload would exceed your quota
- 429 RATE_LIMITED       too many requests; back off and retry (Retry-After header, seconds)

## Pagination
List endpoints take page (1-based) and limit (max 100); return total alongside items.
GET /files?page=2&limit=50&sort=uploaded_at&dir=desc -> { files: [...], total: 327 }

## Rate limits
Per-key limit. Over limit -> 429 RATE_LIMITED + Retry-After. SDK does not auto-retry.

## Files (uploads two-phase, content-addressed: send SHA-256 first; dedup hit skips bytes)
- POST   /files/upload            init
- POST   /files/upload/complete   finalize
- GET    /files                   list
- GET    /files/:id               metadata
- DELETE /files/:id               delete
POST /files/upload { filename, mime_type, size_bytes, content_sha256_hex, client_encrypted }
  -> { file_id, deduped, upload_url }   // if !deduped, PUT bytes to upload_url then call complete

## Downloads
- POST /files/:id/download-link  -> { url, token, expires_at }  (short-lived, one-time)

## Sharing
- POST /files/:id/share/link { expires_at, max_uses, password, allow_download } -> { url, token }

## Storage
- GET /storage/summary -> { quota_bytes, used_bytes, available_bytes, pct_used }

## Webhooks (see webhooks guide for signatures/retries)
- POST   /webhooks      create endpoint
- GET    /webhooks      list endpoints
- DELETE /webhooks/:id  delete endpoint
`;

function M({ m }: { m: 'GET' | 'POST' | 'DELETE' }) {
  const cls = m === 'GET' ? 'method-get' : m === 'POST' ? 'method-post' : 'method-del';
  return <span className={`method ${cls}`}>{m}</span>;
}

function Endpoint({ m, path, children }: { m: 'GET' | 'POST' | 'DELETE'; path: string; children?: React.ReactNode }) {
  return (
    <div className="endpoint">
      <M m={m} />
      <span className="path">{path}</span>
      {children && <span className="caption muted" style={{ marginLeft: 'auto' }}>{children}</span>}
    </div>
  );
}

export default function ApiReference() {
  return (
    <>
      <TopNav />
      <header className="page-hero soft">
        <div className="container">
          <div className="eyebrow" style={{ marginBottom: 14 }}>Developers · REST API</div>
          <h1 className="display-lg">API reference</h1>
          <p className="body-md muted" style={{ marginTop: 16, maxWidth: 620, fontSize: 18 }}>
            A predictable, resource-oriented JSON API over HTTPS. Authenticate with a scoped API key and you have the full platform.
          </p>
          <CopyReadme markdown={README} />
        </div>
      </header>

      <main className="section" style={{ paddingTop: 48, paddingBottom: 96 }}>
        <div className="container doc-grid">
          <nav className="doc-nav">
            <div className="doc-nav-h">Reference</div>
            <a href="#base-url">Base URL</a>
            <a href="#authentication">Authentication</a>
            <a href="#errors">Errors</a>
            <a href="#pagination">Pagination</a>
            <a href="#rate-limits">Rate limits</a>
            <div className="doc-nav-h">Resources</div>
            <a href="#files">Files</a>
            <a href="#downloads">Downloads</a>
            <a href="#sharing">Sharing</a>
            <a href="#storage">Storage</a>
            <a href="#webhooks">Webhooks</a>
          </nav>

          <article className="prose">
            <h2 id="base-url">Base URL</h2>
            <p>All requests are made to your platform host over HTTPS. The SDK defaults to <code>http://localhost:3000</code> in development; set <code>baseUrl</code> to your production host.</p>
            <CodeBlock code="https://api.example.com" />

            <h2 id="authentication">Authentication</h2>
            <p>Pass your API key as a Bearer token. Keys are scoped and environment-bound (<code>sk_live_…</code> / <code>sk_test_…</code>). Never expose a <code>live</code> key in client-side code — see <Link href="/developers/api-keys">API keys</Link>.</p>
            <CodeBlock code={`curl https://api.example.com/files \\
  -H "Authorization: Bearer sk_live_xxx"`} />
            <p>A request whose key lacks the required scope returns <code>403 FORBIDDEN</code>.</p>

            <h2 id="errors">Errors</h2>
            <p>The API uses standard HTTP status codes. Error bodies share a single envelope:</p>
            <CodeBlock code={`{
  "error": {
    "code": "QUOTA_EXCEEDED",
    "message": "Not enough storage to upload this file.",
    "details": { "needed_bytes": 5242880, "available_bytes": 1048576 }
  }
}`} />
            <ul>
              <li><code>400 VALIDATION_ERROR</code> — malformed or missing parameters</li>
              <li><code>401 UNAUTHORIZED</code> — missing or invalid API key</li>
              <li><code>403 FORBIDDEN</code> — key lacks the required scope</li>
              <li><code>404 NOT_FOUND</code> — resource doesn’t exist or isn’t yours</li>
              <li><code>409 QUOTA_EXCEEDED</code> — upload would exceed your quota</li>
              <li><code>429 RATE_LIMITED</code> — too many requests; back off and retry</li>
            </ul>

            <h2 id="pagination">Pagination</h2>
            <p>List endpoints accept <code>page</code> (1-based) and <code>limit</code> (max 100) query parameters and return a <code>total</code> count alongside the items.</p>
            <CodeBlock code={`GET /files?page=2&limit=50&sort=uploaded_at&dir=desc

{ "files": [ ... ], "total": 327 }`} />

            <h2 id="rate-limits">Rate limits</h2>
            <p>Each key has its own limit (configurable per key). When you exceed it the API responds with <code>429 RATE_LIMITED</code> and a <code>Retry-After</code> header in seconds. The SDK does not retry automatically — wrap calls in your own backoff if you push the limit.</p>

            <hr />

            <h2 id="files">Files</h2>
            <p>Uploads are two-phase and content-addressed. You send the file’s SHA-256 first; on a dedup hit the bytes are never re-sent.</p>
            <Endpoint m="POST" path="/files/upload">init</Endpoint>
            <Endpoint m="POST" path="/files/upload/complete">finalize</Endpoint>
            <Endpoint m="GET" path="/files">list</Endpoint>
            <Endpoint m="GET" path="/files/:id">metadata</Endpoint>
            <Endpoint m="DELETE" path="/files/:id">delete</Endpoint>
            <p style={{ marginTop: 16 }}>Initialize an upload by sending the hash and metadata. If <code>deduped</code> is true you’re done; otherwise <code>PUT</code> the bytes to <code>upload_url</code> and call complete.</p>
            <CodeBlock code={`POST /files/upload
{
  "filename": "photo.jpg",
  "mime_type": "image/jpeg",
  "size_bytes": 50432,
  "content_sha256_hex": "9f86d08…",
  "client_encrypted": false
}

→ { "file_id": "...", "deduped": false, "upload_url": "https://..." }`} />

            <h2 id="downloads">Downloads</h2>
            <p>Mint a short-lived, one-time download link for any file.</p>
            <Endpoint m="POST" path="/files/:id/download-link">one-time link</Endpoint>
            <CodeBlock code={`POST /files/abc/download-link

→ { "url": "https://...", "token": "...", "expires_at": "2026-01-01T00:00:00Z" }`} />

            <h2 id="sharing">Sharing</h2>
            <p>Create a signed share link with expiry, use limits, password and a download toggle.</p>
            <Endpoint m="POST" path="/files/:id/share/link">create share link</Endpoint>
            <CodeBlock code={`POST /files/abc/share/link
{
  "expires_at": "2026-02-01T00:00:00Z",
  "max_uses": 5,
  "password": "optional",
  "allow_download": true
}

→ { "url": "https://...", "token": "..." }`} />

            <h2 id="storage">Storage</h2>
            <p>Read your current quota and usage.</p>
            <Endpoint m="GET" path="/storage/summary">quota + usage</Endpoint>
            <CodeBlock code={`GET /storage/summary

→ {
  "quota_bytes": 11811160064,
  "used_bytes": 8804682465,
  "available_bytes": 3006477599,
  "pct_used": 74.5
}`} />

            <h2 id="webhooks">Webhooks</h2>
            <p>Register endpoints to receive signed events. See the <Link href="/developers/webhooks">webhooks guide</Link> for signatures and retries.</p>
            <Endpoint m="POST" path="/webhooks">create endpoint</Endpoint>
            <Endpoint m="GET" path="/webhooks">list endpoints</Endpoint>
            <Endpoint m="DELETE" path="/webhooks/:id">delete endpoint</Endpoint>

            <hr />
            <p className="muted">Prefer types over curl? The <Link href="/developers/sdk/typescript">TypeScript SDK</Link> wraps every endpoint above, or run the <Link href="/developers/sdk/server">Server SDK</Link> to reach it from any language.</p>
          </article>
        </div>
      </main>
      <Footer />
    </>
  );
}
