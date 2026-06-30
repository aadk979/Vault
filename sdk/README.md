# @platform/storage-sdk

Typed TypeScript client for the Digital Storage Platform. Runs in Node 20+ and
modern browsers (both provide global `fetch` and Web Crypto for the upload hash).

```bash
npm install @platform/storage-sdk
```

```typescript
import { StorageClient } from '@platform/storage-sdk';

const client = new StorageClient({ apiKey: 'sk_live_...', baseUrl: 'https://api.example.com' });

// Upload (content-addressed dedup — no bytes re-sent on a hash hit)
const { file, deduped } = await client.upload({
  file: blobOrUint8Array,
  filename: 'photo.jpg',
  mimeType: 'image/jpeg',
  onProgress: (pct) => console.log(pct),
});

// List + download
const { files } = await client.listFiles({ mimeType: 'application/pdf', sort: 'uploaded_at', dir: 'desc' });
const bytes = await client.download(file.id);

// Share + webhooks + storage
const { url } = await client.createShareLink(file.id, { maxUses: 5, allowDownload: true });
const hook = await client.createWebhook({ url: 'https://me.com/hooks', events: ['file.upload'] });
const status = await client.getStorageStatus();
```

### Shared pools

Pools are shared storage spaces. Upload into a pool, list everyone's pool files,
move files in and out, and manage members and the pool's shared quota:

```typescript
// Create a pool and invite a teammate
const { pool } = await client.createPool({ name: 'Team assets' });
await client.invitePoolMember(pool.id, { email: 'teammate@example.com' });

// Upload into the pool and list every member's files in it
await client.upload({ file: blobOrUint8Array, filename: 'logo.png', poolId: pool.id });
const { files } = await client.listFiles({ poolId: pool.id });

// Move a personal file into the pool (or pass null to move it back)
await client.moveFile(personalFile.id, pool.id);

// Shared pool quota/usage, and allocate one of your grants to the pool
const poolStatus = await client.getPoolStorage(pool.id);
await client.addPoolGrant(pool.id, grantId);
```

Build: `npm install && npm run build` → `dist/`.
