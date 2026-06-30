'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { TopNav } from '@/components/TopNav';
import { Footer } from '@/components/Footer';
import { CodeBlock } from '@/components/CodeBlock';
import { CopyReadme } from '@/components/CopyReadme';

const README = `# TypeScript SDK — @platform/storage-sdk

Fully typed client for Node 20+ and modern browsers (both provide global fetch and Web Crypto). ESM, type declarations included, zero runtime dependencies.

## Install
npm install @platform/storage-sdk

## Initialize
import { StorageClient } from '@platform/storage-sdk';
const client = new StorageClient({
  apiKey: process.env.STORAGE_KEY!,   // sk_live_… / sk_test_…
  baseUrl: 'https://api.example.com', // defaults to localhost:3000
});
In the browser only use a test key or a key behind your own backend proxy.

## Methods
- upload({ file, filename, mimeType, folderId?, poolId?, clientEncrypted?, onProgress? }) -> { file, deduped }
  file: Blob | Uint8Array | ArrayBuffer. SHA-256 hashed client-side; bytes skipped on a dedup hit. onProgress reports 0–100. Pass poolId to upload into a shared pool.
- listFiles({ folderId?, poolId?, mimeType?, search?, sort?, dir?, page?, limit? }) -> { files, total }
  Pass poolId to list every member's files in that pool; omit it for your personal files.
- getFile(id) -> file metadata (renderable files include content_url; pool_id set for pool files)
- download(id) -> ArrayBuffer (follows a one-time link)
- getDownloadLink(id) -> { url, expires_at }
- moveFile(id, poolId) -> file metadata  // poolId string moves into a pool; null moves back to personal
- createShareLink(id, { expiresAt, maxUses, password, allowDownload }) -> { url }
- getStorageStatus() -> { quota_bytes, used_bytes, available_bytes, pct_used }
- createWebhook({ url, events, environment }) -> { id, secret }  // secret shown once

## Pools (shared storage)
- listPools() -> { pools }
- createPool({ name }) -> { pool }                 // caller becomes owner
- updatePool(id, { name }) -> { pool }             // owner only
- deletePool(id) -> void                           // owner only
- getPoolStorage(id) -> { quota_bytes, used_bytes, available_bytes }
- listPoolMembers(id) -> { members }
- invitePoolMember(id, { email, quotaCapBytes? }) -> { ok }   // owner only
- acceptPoolInvite(id) -> { accepted }
- removePoolMember(id, userId) -> void             // owner removes others; member removes self
- addPoolGrant(id, grantId) -> { new_grant_id }    // allocate a personal grant to the pool (owner only)

## Errors
Failed requests throw StorageError with { status, code, details? }.
import { StorageError } from '@platform/storage-sdk';
try { await client.upload({ file, filename: 'big.iso' }); }
catch (e) { if (e instanceof StorageError && e.code === 'QUOTA_EXCEEDED') { /* e.details */ } else throw e; }
`;

export default function TypeScriptSdkDocs() {
  return (
    <>
      <TopNav />
      <header className="page-hero soft">
        <div className="container">
          <Link href="/developers/sdk" className="row" style={{ gap: 6, color: 'var(--muted)', fontSize: 14, marginBottom: 18 }}>
            <ArrowLeft size={15} /> All SDKs
          </Link>
          <div className="eyebrow" style={{ marginBottom: 14 }}>Developers · TypeScript SDK</div>
          <h1 className="display-lg">TypeScript SDK</h1>
          <p className="body-md muted" style={{ marginTop: 16, maxWidth: 640, fontSize: 18 }}>
            <code>@platform/storage-sdk</code> is a fully typed client for Node 20+ and modern browsers — both provide
            global <code>fetch</code> and Web Crypto for the upload hash.
          </p>
          <CopyReadme markdown={README} />
        </div>
      </header>

      <main className="section" style={{ paddingTop: 48, paddingBottom: 96 }}>
        <div className="container doc-grid">
          <nav className="doc-nav">
            <div className="doc-nav-h">Guide</div>
            <a href="#install">Install</a>
            <a href="#init">Initialize</a>
            <a href="#upload">Upload</a>
            <a href="#list">List &amp; fetch</a>
            <a href="#download">Download</a>
            <a href="#pools">Pools</a>
            <a href="#share">Share links</a>
            <a href="#storage">Storage status</a>
            <a href="#webhooks">Webhooks</a>
            <a href="#errors">Error handling</a>
          </nav>

          <article className="prose">
            <h2 id="install">Install</h2>
            <CodeBlock code="npm install @platform/storage-sdk" />
            <p>The package ships ESM with type declarations. It has no runtime dependencies — it uses the platform’s built-in <code>fetch</code> and <code>crypto.subtle</code>.</p>

            <h2 id="init">Initialize</h2>
            <p>Create a client with a scoped API key. In the browser, only ever use a <code>test</code> key or a key behind your own backend proxy.</p>
            <CodeBlock code={`import { StorageClient } from '@platform/storage-sdk';

const client = new StorageClient({
  apiKey: process.env.STORAGE_KEY!,        // sk_live_… / sk_test_…
  baseUrl: 'https://api.example.com',      // defaults to localhost:3000
});`} />

            <h2 id="upload">Upload</h2>
            <p><code>upload()</code> hashes your bytes with SHA-256, initializes the upload, and skips the byte transfer entirely on a dedup hit. The optional <code>onProgress</code> callback reports 0–100. Pass <code>poolId</code> to upload into a <a href="#pools">shared pool</a> instead of your personal storage.</p>
            <CodeBlock code={`const { file, deduped } = await client.upload({
  file: blobOrUint8Array,        // Blob | Uint8Array | ArrayBuffer
  filename: 'photo.jpg',
  mimeType: 'image/jpeg',
  folderId: undefined,
  poolId: undefined,             // set to upload into a shared pool
  clientEncrypted: false,
  onProgress: (pct) => console.log(pct),
});

if (deduped) console.log('Already on the platform — no bytes sent.');`} />

            <h2 id="list">List &amp; fetch</h2>
            <p>List with filters and pagination, or fetch a single file’s metadata. Renderable files include a <code>content_url</code>. Pass <code>poolId</code> to list a <a href="#pools">pool</a>’s files (every member’s); omit it for your personal files.</p>
            <CodeBlock code={`const { files, total } = await client.listFiles({
  mimeType: 'application/pdf',
  search: 'invoice',
  sort: 'uploaded_at',
  dir: 'desc',
  page: 1,
  limit: 50,
  // poolId: pool.id,            // scope the listing to a shared pool
});

const meta = await client.getFile(files[0].id);`} />

            <h2 id="download">Download</h2>
            <p>Get a one-time link, or let the SDK follow it and hand you the bytes.</p>
            <CodeBlock code={`// Just the bytes
const buf = await client.download(file.id);   // ArrayBuffer

// Or the raw one-time link
const { url, expires_at } = await client.getDownloadLink(file.id);`} />

            <h2 id="pools">Pools</h2>
            <p>
              Pools are shared storage spaces. Create one (you become its owner), invite members by email, and the
              whole team uploads into the same space. Pool uploads draw on the pool’s shared quota — not your personal
              one — and listing a pool returns every member’s files in it.
            </p>
            <CodeBlock code={`// Create a pool and invite a teammate
const { pool } = await client.createPool({ name: 'Team assets' });
await client.invitePoolMember(pool.id, { email: 'teammate@example.com' });

// Upload into the pool, then list every member's files in it
await client.upload({ file: blobOrUint8Array, filename: 'logo.png', poolId: pool.id });
const { files } = await client.listFiles({ poolId: pool.id });`} />
            <p>Move existing files between personal storage and a pool, and inspect or fund the pool’s shared quota:</p>
            <CodeBlock code={`// Move a personal file into the pool (pass null to move it back)
await client.moveFile(personalFile.id, pool.id);

// Shared pool quota/usage
const status = await client.getPoolStorage(pool.id);
// { quota_bytes, used_bytes, available_bytes }

// Allocate one of your storage grants to the pool (owner only)
await client.addPoolGrant(pool.id, grantId);`} />
            <p>An invited member accepts before they can read or upload; owners and members can manage membership:</p>
            <CodeBlock code={`await client.acceptPoolInvite(pool.id);          // invitee accepts
const { members } = await client.listPoolMembers(pool.id);
await client.removePoolMember(pool.id, userId);  // owner removes others; a member removes self
await client.updatePool(pool.id, { name: 'Renamed' });
await client.deletePool(pool.id);`} />

            <h2 id="share">Share links</h2>
            <CodeBlock code={`const { url } = await client.createShareLink(file.id, {
  expiresAt: new Date(Date.now() + 7 * 864e5),
  maxUses: 5,
  password: 'secret',
  allowDownload: true,
});`} />

            <h2 id="storage">Storage status</h2>
            <CodeBlock code={`const s = await client.getStorageStatus();
// { quota_bytes, used_bytes, available_bytes, pct_used }`} />

            <h2 id="webhooks">Webhooks</h2>
            <p>Register an endpoint and store the returned signing secret (shown once).</p>
            <CodeBlock code={`const { id, secret } = await client.createWebhook({
  url: 'https://me.com/hooks',
  events: ['file.upload', 'file.delete'],
  environment: 'live',
});`} />
            <p>Verify deliveries with the signature scheme in the <Link href="/developers/webhooks">webhooks guide</Link>.</p>

            <h2 id="errors">Error handling</h2>
            <p>Failed requests throw a typed <code>StorageError</code> carrying the HTTP <code>status</code>, a stable <code>code</code> and optional <code>details</code>.</p>
            <CodeBlock code={`import { StorageError } from '@platform/storage-sdk';

try {
  await client.upload({ file, filename: 'big.iso' });
} catch (e) {
  if (e instanceof StorageError && e.code === 'QUOTA_EXCEEDED') {
    console.log('Need more space', e.details);
  } else {
    throw e;
  }
}`} />

            <hr />
            <p className="muted">Not building in TypeScript? The <Link href="/developers/sdk/server">Server SDK</Link> exposes this same client over localhost REST. Or see the <Link href="/developers/api">REST API reference</Link>.</p>
          </article>
        </div>
      </main>
      <Footer />
    </>
  );
}
