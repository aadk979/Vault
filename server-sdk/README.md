# @platform/storage-server-sdk

A **localhost REST bridge** over [`@platform/storage-sdk`](../sdk). Run it once on
your machine and your app — in **any language** — gets the full SDK by making HTTP
requests to `127.0.0.1`. No client to port, no API key in your app.

> Use this when the native TypeScript SDK doesn't fit your stack (Python, Go, Rust,
> PHP, Ruby, a shell script…). For Node/browser apps, use `@platform/storage-sdk`
> directly — it's lighter.

## How it's secured

The bridge holds the real API key; your app never sees it. Three independent
checks gate **every** request (any one failing → `403`):

1. **Loopback peer only** — the server binds to `127.0.0.1` and rejects any
   connection whose socket peer isn't a loopback address. Nothing off-box can reach it.
2. **Host-header pinning** — only loopback hostnames are accepted, defeating
   DNS-rebinding (a remote web page resolving a name to `127.0.0.1`).
3. **Gateway token** — a per-run 256-bit secret must be sent as `X-Local-Token`
   (constant-time compared). Stops other local processes and browser CSRF from
   using the bridge.

Proxy headers (`X-Forwarded-*`) are ignored, so the peer-address check can't be spoofed.

## Run it

It's an SDK, not a separate service to deploy. Install it, then write a few lines
that import the `createBridge` boot function and run them — that *is* the server.

```bash
npm install @platform/storage-server-sdk
```

```typescript
// bridge.ts
import { createBridge } from '@platform/storage-server-sdk';

const bridge = await createBridge({
  apiKey: process.env.STORAGE_API_KEY!,   // stays inside this process
  baseUrl: 'https://api.example.com',
  port: 7071,                             // omit for a random free port
});

console.log(`Bridge on ${bridge.url}`);
console.log(`Token:     ${bridge.token}`); // send as X-Local-Token
// await bridge.close() when you're done.
```

```bash
STORAGE_API_KEY=sk_live_... npx tsx bridge.ts
# or compile once: tsc && STORAGE_API_KEY=sk_live_... node bridge.js
```

`createBridge` options: `apiKey` (required), `baseUrl`, `environment` `'live'|'test'`,
`host` (`127.0.0.1` default, `'::1'` for IPv6), `port` (0 = random free port),
`token` (auto-generated if omitted), `maxBodySize` (default `'256mb'`). It returns
`{ url, token, port, host, server, close() }`.

### CLI (optional)

Don't want to write a file? The package also ships a `storage-server-sdk` command:

```bash
STORAGE_API_KEY=sk_live_... npx storage-server-sdk --port 7071 --base-url https://api.example.com
```

Flags mirror the options above: `--port`, `--host`, `--base-url`, `--environment`,
`--max-body`. Env equivalents: `PORT`, `STORAGE_BASE_URL`, `STORAGE_BRIDGE_TOKEN`
(fix the token across restarts), `STORAGE_MAX_BODY`.

## Endpoints

Every request needs the `X-Local-Token` header. Errors use the platform shape
`{ "error": { "code", "message", "details? } }`.

| Method & path | SDK method | Notes |
|---|---|---|
| `GET /v1/health` | — | Liveness. |
| `POST /v1/files/upload` | `upload()` | See upload formats below. Accepts `poolId` to upload into a pool. |
| `GET /v1/files` | `listFiles()` | Query: `folderId, poolId, tags` (csv), `mimeType, search, sort, dir, page, limit`. `poolId` lists every member's files in that pool. |
| `GET /v1/files/:id` | `getFile()` | Metadata (+ `content_url` when renderable). |
| `DELETE /v1/files/:id` | `deleteFile()` | `204` on success. |
| `POST /v1/files/:id/move` | `moveFile()` | Body: `poolId` (string → into pool, `null` → back to personal). |
| `POST /v1/files/:id/download-link` | `getDownloadLink()` | One-time link metadata. |
| `GET /v1/files/:id/content` | `download()` | Raw bytes. `?as=base64` → JSON envelope. |
| `POST /v1/files/:id/share/link` | `createShareLink()` | Body: `expiresAt, maxUses, password, allowDownload, label`. |
| `GET /v1/storage/summary` | `getStorageStatus()` | Personal quota/usage. |
| `GET /v1/pools` | `listPools()` | Pools the caller owns or has joined. |
| `POST /v1/pools` | `createPool()` | Body: `name`. Caller becomes owner. |
| `PATCH /v1/pools/:id` | `updatePool()` | Body: `name` (owner only). |
| `DELETE /v1/pools/:id` | `deletePool()` | `204` on success (owner only). |
| `GET /v1/pools/:id/storage` | `getPoolStorage()` | Shared pool quota/usage. |
| `GET /v1/pools/:id/members` | `listPoolMembers()` | Owner + members, with roles. |
| `POST /v1/pools/:id/members` | `invitePoolMember()` | Body: `email, quotaCapBytes?` (owner only). |
| `POST /v1/pools/:id/members/accept` | `acceptPoolInvite()` | Accept a pending invite. |
| `DELETE /v1/pools/:id/members/:userId` | `removePoolMember()` | Owner removes others; member removes self. |
| `POST /v1/pools/:id/grants` | `addPoolGrant()` | Body: `grantId`. Allocate a personal grant to the pool (owner only). |
| `POST /v1/webhooks` | `createWebhook()` | Body: `url, events[], environment?`. |

### Upload — two equivalent forms

**JSON (base64 body):**

```bash
curl -X POST http://127.0.0.1:7071/v1/files/upload \
  -H "X-Local-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"filename":"a.txt","mimeType":"text/plain","contentBase64":"aGVsbG8="}'
```

**Raw bytes (efficient for large files):**

```bash
curl -X POST "http://127.0.0.1:7071/v1/files/upload?filename=a.bin&mimeType=application/octet-stream" \
  -H "X-Local-Token: $TOKEN" -H 'Content-Type: application/octet-stream' \
  --data-binary @a.bin
```

Both return the SDK's `{ file, deduped }` (content-addressed dedup is preserved —
no bytes re-sent on a hash hit). Add `poolId` (JSON body field or query param) to
upload into a shared pool you've joined instead of your personal storage.

### Pools

Pools are shared storage spaces. Members upload into the pool with `poolId` and see
every member's pool files when they list with `poolId`:

```bash
# create a pool, then upload into it
PID=$(curl -s -X POST http://127.0.0.1:7071/v1/pools \
  -H "X-Local-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"Team assets"}' | jq -r .pool.id)

curl -X POST "http://127.0.0.1:7071/v1/files/upload?filename=a.bin&poolId=$PID" \
  -H "X-Local-Token: $TOKEN" -H 'Content-Type: application/octet-stream' --data-binary @a.bin

# list the pool's files and check its shared quota
curl "http://127.0.0.1:7071/v1/files?poolId=$PID" -H "X-Local-Token: $TOKEN"
curl "http://127.0.0.1:7071/v1/pools/$PID/storage" -H "X-Local-Token: $TOKEN"
```

### Example (Python)

```python
import requests
B, H = "http://127.0.0.1:7071", {"X-Local-Token": TOKEN}
requests.post(f"{B}/v1/files/upload", headers=H,
              json={"filename": "a.txt", "contentBase64": "aGk="}).json()
requests.get(f"{B}/v1/files", headers=H, params={"sort": "uploaded_at", "dir": "desc"}).json()
```

Build: `npm install && npm run build` → `dist/`.
