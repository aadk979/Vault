/**
 * @platform/storage-sdk
 * Typed client for the Digital Storage Platform. Works in Node 20+ and browsers
 * (both expose global fetch and Web Crypto). Authenticates with an API key.
 *
 *   import { StorageClient } from '@platform/storage-sdk';
 *   const client = new StorageClient({ apiKey: 'sk_live_...' });
 */

export interface StorageClientOptions {
  apiKey: string;
  baseUrl?: string;
  environment?: 'live' | 'test';
}

export interface FileMeta {
  id: string;
  original_filename: string;
  mime_type: string;
  size_bytes: number;
  is_renderable: boolean;
  client_encrypted: boolean;
  scan_status: string;
  content_sha256: string;
  /** Owning pool, or null/undefined for a personal file. */
  pool_id?: string | null;
  folder_id?: string | null;
  created_at: string;
}

export interface UploadParams {
  file: Blob | Uint8Array | ArrayBuffer;
  filename: string;
  mimeType?: string;
  folderId?: string;
  /** Upload into a shared pool the caller has accepted membership in. */
  poolId?: string;
  clientEncrypted?: boolean;
  onProgress?: (pct: number) => void;
}

export interface ShareLinkOptions {
  expiresAt?: Date;
  maxUses?: number;
  password?: string;
  allowDownload?: boolean;
  label?: string;
}

export interface ListFilesParams {
  folderId?: string;
  /** Scope the listing to a pool. Lists every member's files in that pool. */
  poolId?: string;
  tags?: string[];
  mimeType?: string;
  search?: string;
  sort?: 'name' | 'size' | 'uploaded_at' | 'type';
  dir?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}

export type PoolRole = 'owner' | 'member';

export interface Pool {
  id: string;
  name: string;
  owner_id?: string;
  member_role?: PoolRole;
  accepted_at?: string | null;
  is_owner?: boolean;
  created_at: string;
}

export interface PoolMember {
  user_id: string;
  member_role: PoolRole;
  quota_cap_bytes: number | null;
  invited_at: string;
  accepted_at: string | null;
  display_name: string;
}

export interface PoolStorageStatus {
  quota_bytes: number;
  used_bytes: number;
  available_bytes: number;
}

export interface InvitePoolMemberParams {
  email: string;
  /** Optional per-member cap on how many pool bytes this member may consume. */
  quotaCapBytes?: number;
}

export class StorageError extends Error {
  code: string;
  status: number;
  details?: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data as unknown as BufferSource);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function toBytes(input: Blob | Uint8Array | ArrayBuffer): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  return new Uint8Array(await input.arrayBuffer());
}

export class StorageClient {
  private apiKey: string;
  private baseUrl: string;

  constructor(opts: StorageClientOptions) {
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? 'http://localhost:3000').replace(/\/$/, '');
  }

  private async req<T>(path: string, init: { method?: string; body?: unknown; query?: Record<string, any> } = {}): Promise<T> {
    let url = `${this.baseUrl}${path}`;
    if (init.query) {
      const qs = Object.entries(init.query)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
        .join('&');
      if (qs) url += `?${qs}`;
    }
    const headers: Record<string, string> = { Authorization: `Bearer ${this.apiKey}` };
    if (init.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(url, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const e = data?.error ?? {};
      throw new StorageError(res.status, e.code ?? 'ERROR', e.message ?? res.statusText, e.details);
    }
    return data as T;
  }

  /** Upload a file with content-addressed dedup. Skips the byte upload on a dedup hit. */
  async upload(params: UploadParams): Promise<{ file: FileMeta | { id: string }; deduped: boolean }> {
    const bytes = await toBytes(params.file);
    const hash = await sha256Hex(bytes);
    params.onProgress?.(15);
    const init = await this.req<any>('/files/upload', {
      method: 'POST',
      body: {
        filename: params.filename,
        mime_type: params.mimeType ?? 'application/octet-stream',
        size_bytes: bytes.byteLength,
        content_sha256_hex: hash,
        folder_id: params.folderId,
        pool_id: params.poolId,
        client_encrypted: params.clientEncrypted ?? false,
      },
    });
    if (init.deduped) {
      params.onProgress?.(100);
      return { file: { id: init.file_id }, deduped: true };
    }
    params.onProgress?.(50);
    const put = await fetch(init.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': params.mimeType ?? 'application/octet-stream' },
      body: new Blob([bytes as unknown as BlobPart]),
    });
    if (!put.ok) throw new StorageError(put.status, 'UPLOAD_FAILED', 'Failed to upload to storage');
    params.onProgress?.(90);
    const file = await this.req<FileMeta>('/files/upload/complete', { method: 'POST', body: { file_id: init.file_id } });
    params.onProgress?.(100);
    return { file, deduped: false };
  }

  /** File metadata; includes content_url for renderable files. */
  getFile(id: string): Promise<FileMeta & { content_url?: string }> {
    return this.req(`/files/${id}`);
  }

  listFiles(params: ListFilesParams = {}): Promise<{ files: FileMeta[]; total: number }> {
    return this.req('/files', {
      query: {
        folder_id: params.folderId,
        pool_id: params.poolId,
        tag_ids: params.tags?.join(','),
        mime_type: params.mimeType,
        search: params.search,
        sort: params.sort,
        dir: params.dir,
        page: params.page,
        limit: params.limit,
      },
    });
  }

  /** One-time download link for any file (renderable or not). */
  getDownloadLink(id: string): Promise<{ url: string; token: string; expires_at: string }> {
    return this.req(`/files/${id}/download-link`, { method: 'POST', body: {} });
  }

  /** Download a file's bytes (follows the one-time link). */
  async download(id: string): Promise<ArrayBuffer> {
    const { url } = await this.getDownloadLink(id);
    const res = await fetch(url);
    if (!res.ok) throw new StorageError(res.status, 'DOWNLOAD_FAILED', 'Download failed');
    return res.arrayBuffer();
  }

  deleteFile(id: string): Promise<void> {
    return this.req(`/files/${id}`, { method: 'DELETE' });
  }

  /**
   * Move a file between personal storage and a pool. Pass a pool id to move it
   * into that pool (quota is re-charged against the pool), or null to move it
   * back to the caller's personal storage.
   */
  moveFile(id: string, poolId: string | null): Promise<FileMeta> {
    return this.req(`/files/${id}/move`, { method: 'POST', body: { pool_id: poolId } });
  }

  getStorageStatus(): Promise<{ quota_bytes: number; used_bytes: number; available_bytes: number; pct_used: number }> {
    return this.req('/storage/summary');
  }

  async createShareLink(fileId: string, opts: ShareLinkOptions = {}): Promise<{ url: string; token: string }> {
    return this.req(`/files/${fileId}/share/link`, {
      method: 'POST',
      body: {
        expires_at: opts.expiresAt?.toISOString(),
        max_uses: opts.maxUses,
        password: opts.password,
        allow_download: opts.allowDownload ?? true,
        label: opts.label,
      },
    });
  }

  createWebhook(params: { url: string; events: string[]; environment?: 'live' | 'test' }): Promise<{ id: string; secret: string }> {
    return this.req('/webhooks', { method: 'POST', body: params });
  }

  // --- Pools ----------------------------------------------------------------
  // Shared storage pools the caller owns or has joined. Pool files are uploaded
  // with `poolId` (upload / moveFile) and listed with `poolId` (listFiles).

  /** Pools the caller owns or is a member of. */
  listPools(): Promise<{ pools: Pool[] }> {
    return this.req('/pools');
  }

  /** Create a pool. The caller becomes its owner. */
  createPool(params: { name: string }): Promise<{ pool: Pool }> {
    return this.req('/pools', { method: 'POST', body: { name: params.name } });
  }

  /** Rename a pool (owner only). */
  updatePool(id: string, params: { name: string }): Promise<{ pool: Pool }> {
    return this.req(`/pools/${id}`, { method: 'PATCH', body: { name: params.name } });
  }

  /** Delete a pool (owner only). */
  deletePool(id: string): Promise<void> {
    return this.req(`/pools/${id}`, { method: 'DELETE' });
  }

  /** Aggregate quota/usage for a pool's shared storage. */
  getPoolStorage(id: string): Promise<PoolStorageStatus> {
    return this.req(`/pools/${id}/storage`);
  }

  /** Members of a pool (owner + accepted/pending members). */
  listPoolMembers(id: string): Promise<{ members: PoolMember[] }> {
    return this.req(`/pools/${id}/members`);
  }

  /** Invite a user (by email) to a pool, optionally with a per-member byte cap. */
  invitePoolMember(id: string, params: InvitePoolMemberParams): Promise<{ ok: true }> {
    return this.req(`/pools/${id}/members`, {
      method: 'POST',
      body: { email: params.email, quota_cap_bytes: params.quotaCapBytes },
    });
  }

  /** Accept a pending invite to a pool the caller was invited to. */
  acceptPoolInvite(id: string): Promise<{ accepted: true }> {
    return this.req(`/pools/${id}/members/accept`, { method: 'POST', body: {} });
  }

  /** Remove a member from a pool (owner removes others; a member removes themselves). */
  removePoolMember(id: string, userId: string): Promise<void> {
    return this.req(`/pools/${id}/members/${userId}`, { method: 'DELETE' });
  }

  /** Allocate one of the caller's personal storage grants to a pool (owner only). */
  addPoolGrant(id: string, grantId: string): Promise<{ new_grant_id: string }> {
    return this.req(`/pools/${id}/grants`, { method: 'POST', body: { grant_id: grantId } });
  }
}

export default StorageClient;
