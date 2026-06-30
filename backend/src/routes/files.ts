import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { withUser, sysQuery } from '../db.js';
import { parse, clientIp } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { config } from '../config.js';
import { sha256, randomToken } from '../lib/crypto.js';
import { presignPut, presignGet, hashObject, deleteObject, getObjectBuffer, putObjectBuffer, bucket } from '../lib/s3.js';
import { audit } from '../lib/audit.js';
import { queues } from '../queues.js';
import { rateLimit } from '../lib/redis.js';

const SCAN_OK = ['clean', 'skipped'];

// Scan jobs retry on transient engine/IO errors with exponential backoff.
const SCAN_JOB_OPTS = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 30000 },
  removeOnComplete: true,
} as any;

export default async function filesRoutes(app: FastifyInstance) {
  // ---- List ----------------------------------------------------------------
  app.get('/', async (req) => {
    app.requireScope(req, 'files:read');
    const { userId } = req.auth!;
    const q = parse(
      z.object({
        folder_id: z.string().uuid().optional(),
        pool_id: z.string().uuid().optional(),
        tag_ids: z.string().optional(), // comma-separated
        tag_mode: z.enum(['and', 'or']).default('or'),
        mime_type: z.string().optional(),
        search: z.string().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        sort: z.enum(['name', 'size', 'uploaded_at', 'type']).default('uploaded_at'),
        dir: z.enum(['asc', 'desc']).default('desc'),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(100).default(20),
      }),
      req.query
    );

    const tagIds = q.tag_ids ? q.tag_ids.split(',').filter(Boolean) : [];
    // Scope: a pool view lists every member's files in that pool (RLS files_pool
    // gates access to members); the default personal view lists only the
    // caller's own non-pool files.
    const where: string[] = [`f.status = 'active'`];
    const params: any[] = [userId];
    let p = 1;
    if (q.pool_id) {
      params.push(q.pool_id);
      where.push(
        `f.pool_id = $${++p}`,
        `EXISTS (SELECT 1 FROM pool_members pm WHERE pm.pool_id = f.pool_id AND pm.user_id = $1 AND pm.accepted_at IS NOT NULL)`
      );
    } else {
      where.push(`f.user_id = $1`, `f.pool_id IS NULL`);
    }
    if (q.folder_id) { params.push(q.folder_id); where.push(`f.folder_id = $${++p}`); }
    if (q.mime_type) { params.push(q.mime_type); where.push(`f.mime_type = $${++p}`); }
    if (q.search) { params.push(`%${q.search}%`); where.push(`f.original_filename ILIKE $${++p}`); }
    if (q.from) { params.push(q.from); where.push(`f.created_at >= $${++p}`); }
    if (q.to) { params.push(q.to); where.push(`f.created_at <= $${++p}`); }
    if (tagIds.length) {
      params.push(tagIds);
      if (q.tag_mode === 'and') {
        params.push(tagIds.length);
        where.push(
          `f.id IN (SELECT file_id FROM file_tags WHERE tag_id = ANY($${p + 1}) GROUP BY file_id HAVING count(*) = $${p + 2})`
        );
        p += 2;
      } else {
        where.push(`f.id IN (SELECT file_id FROM file_tags WHERE tag_id = ANY($${++p}))`);
      }
    }

    const sortCol = { name: 'f.original_filename', size: 'b.size_bytes', uploaded_at: 'f.created_at', type: 'f.mime_type' }[
      q.sort
    ];
    const offset = (q.page - 1) * q.limit;
    params.push(q.limit, offset);

    return withUser(userId, async (db) => {
      const rows = await db.query(
        `SELECT f.id, f.original_filename, f.stored_filename, f.mime_type, f.file_extension,
                f.client_encrypted, f.scan_status, f.folder_id, f.pool_id,
                f.created_at, b.size_bytes, encode(b.content_sha256,'hex') AS content_sha256
         FROM files f JOIN storage_blobs b ON b.id = f.blob_id
         WHERE ${where.join(' AND ')}
         ORDER BY ${sortCol} ${q.dir.toUpperCase()}
         LIMIT $${p + 1} OFFSET $${p + 2}`,
        params
      );
      const total = await db.query(
        `SELECT count(*)::int AS n FROM files f JOIN storage_blobs b ON b.id=f.blob_id WHERE ${where.join(' AND ')}`,
        params.slice(0, p)
      );
      // Renderability is decided client-side from this descriptor (the live size
      // limit + the renderable-format → viewer-category map), so the limit can
      // change without re-stamping files. The backend re-checks before serving
      // any render URL (see GET /:id) — this is only a display hint.
      const render = await renderDescriptor(db);
      return { files: rows.rows, total: total.rows[0].n, page: q.page, limit: q.limit, render };
    });
  });

  // ---- Upload: initiate (dedup + presign) ----------------------------------
  app.post('/upload', async (req) => {
    app.requireScope(req, 'files:write');
    const { userId } = req.auth!;
    const body = parse(
      z.object({
        filename: z.string().min(1),
        mime_type: z.string().min(1),
        size_bytes: z.number().int().min(0),
        content_sha256_hex: z.string().regex(/^[0-9a-f]{64}$/i),
        folder_id: z.string().uuid().optional(),
        pool_id: z.string().uuid().optional(),
        client_encrypted: z.boolean().default(false),
      }),
      req.body
    );
    const hashBuf = Buffer.from(body.content_sha256_hex, 'hex');
    const ext = body.filename.includes('.') ? body.filename.split('.').pop()! : null;

    return withUser(userId, async (db) => {
      // Pool uploads must target a pool the caller has accepted membership in.
      // (RLS would also reject the insert, but this gives a clean error early.)
      if (body.pool_id) {
        const member = await db.query(
          `SELECT 1 FROM pool_members WHERE pool_id = $1 AND user_id = $2 AND accepted_at IS NOT NULL`,
          [body.pool_id, userId]
        );
        if (member.rows.length === 0) throw new ApiError('FORBIDDEN', 'Not a member of this pool');
      }

      // O(1) headroom pre-check (advisory; the trigger is authoritative). Pool
      // files draw on the shared pool counter (keyed by pool_id); personal files
      // on the caller's personal (user, NULL) counter.
      const qc = (
        await db.query(
          body.pool_id
            ? `SELECT quota_bytes - used_bytes AS avail FROM quota_counters WHERE pool_id = $1`
            : `SELECT quota_bytes - used_bytes AS avail FROM quota_counters WHERE user_id = $1 AND pool_id IS NULL`,
          [body.pool_id ?? userId]
        )
      ).rows[0];
      if (qc && body.size_bytes > qc.avail) {
        throw new ApiError('QUOTA_EXCEEDED', 'Upload would exceed the storage quota', {
          available_bytes: qc.avail,
          file_bytes: body.size_bytes,
        });
      }

      // Dedup lookup on the content hash, scoped to content THIS USER already
      // possesses (i.e. has a completed upload for). Cross-tenant dedup is
      // deliberately disabled: returning a dedup hit on another tenant's blob
      // would let anyone who learns a file's SHA-256 claim its bytes without
      // ever possessing them (and turns the response into a cross-tenant
      // "does this content exist?" oracle). A completed upload is our proof of
      // possession, and its bytes were hash-verified at /upload/complete.
      const hit = (
        await db.query(
          `SELECT b.id, b.size_bytes
             FROM storage_blobs b
            WHERE b.content_sha256 = $1 AND b.status = 'active'
              AND EXISTS (
                SELECT 1 FROM files f
                  JOIN upload_jobs uj ON uj.file_id = f.id
                 WHERE f.blob_id = b.id AND f.user_id = $2 AND uj.status = 'completed'
              )
            LIMIT 1`,
          [hashBuf, userId]
        )
      ).rows[0];

      const salt = (await db.query(`SELECT gen_name_salt() AS s`)).rows[0].s;
      const stored = `${body.filename}_${salt}`;

      if (hit) {
        // Inherit the scan verdict from the existing blob. Block re-claiming
        // content that previously scanned infected.
        const verdicts = (
          await db.query(`SELECT DISTINCT verdict FROM file_scan_results WHERE blob_id=$1`, [hit.id])
        ).rows.map((r) => r.verdict);
        if (verdicts.includes('infected')) {
          throw new ApiError('FILE_INFECTED', 'This content was previously flagged by malware scanning');
        }
        const clean = verdicts.includes('clean');
        // 'queued' = scan in progress (a job is enqueued below); 'clean' = done.
        const scanStatus = clean ? 'clean' : 'queued';
        const file = (
          await db.query(
            `INSERT INTO files
               (user_id, folder_id, pool_id, blob_id, original_filename, stored_filename,
                name_salt, mime_type, file_extension, client_encrypted, scan_status, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'active') RETURNING id`,
            [userId, body.folder_id ?? null, body.pool_id ?? null, hit.id, body.filename, stored, salt,
             body.mime_type, ext, body.client_encrypted, scanStatus]
          )
        ).rows[0];
        await db.query(
          `INSERT INTO upload_jobs (file_id, user_id, status, completed_at, bytes_received)
           VALUES ($1,$2,'completed', now(), $3)`,
          [file.id, userId, hit.size_bytes]
        );
        await audit(db, {
          event_type: 'file.upload',
          actor_user_id: userId,
          file_id: file.id,
          file_name: body.filename,
          file_size_bytes: hit.size_bytes,
          detail: { deduped: true },
        });
        // If the blob has no clean verdict yet, this file must get its own scan
        // job — the worker only resolves the file id it is given, so without
        // this a dedup hit on a still-pending blob would stay pending forever.
        if (!clean) {
          await queues.scan.add('scan', { fileId: file.id, blobId: hit.id }, SCAN_JOB_OPTS);
        }
        if (!body.client_encrypted && body.mime_type.startsWith('image/')) {
          await queues.thumbnail.add('gen', { fileId: file.id, blobId: hit.id });
        }
        return { file_id: file.id, deduped: true };
      }

      // MISS: create the blob, file row (quota charged here), and upload job.
      const blob = (
        await db.query(
          `INSERT INTO storage_blobs (content_sha256, size_bytes, storage_bucket, storage_key, status, ref_count)
           VALUES ($1,$2,$3, 'tmp/'||gen_random_uuid(), 'active', 0) RETURNING id`,
          [hashBuf, body.size_bytes, bucket]
        )
      ).rows[0];
      const storageKey = `blobs/${blob.id}/${body.content_sha256_hex}`;
      await db.query(`UPDATE storage_blobs SET storage_key = $2 WHERE id = $1`, [blob.id, storageKey]);

      const file = (
        await db.query(
          `INSERT INTO files
             (user_id, folder_id, pool_id, blob_id, original_filename, stored_filename,
              name_salt, mime_type, file_extension, client_encrypted, scan_status, status)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'pending','active') RETURNING id`,
          [userId, body.folder_id ?? null, body.pool_id ?? null, blob.id, body.filename, stored, salt,
           body.mime_type, ext, body.client_encrypted]
        )
      ).rows[0];

      await db.query(`INSERT INTO upload_jobs (file_id, user_id, status) VALUES ($1,$2,'pending')`, [
        file.id,
        userId,
      ]);

      const uploadUrl = await presignPut(storageKey, body.mime_type, 900);
      return {
        file_id: file.id,
        deduped: false,
        upload_url: uploadUrl,
        storage_key: storageKey,
        expires_at: new Date(Date.now() + 900_000).toISOString(),
      };
    });
  });

  // ---- Upload: confirm -----------------------------------------------------
  app.post('/upload/complete', async (req) => {
    app.requireScope(req, 'files:write');
    const { userId } = req.auth!;
    const body = parse(z.object({ file_id: z.string().uuid() }), req.body);

    return withUser(userId, async (db) => {
      const f = (
        await db.query(
          `SELECT f.*, b.size_bytes, b.storage_key, b.id AS blob_id,
                  encode(b.content_sha256,'hex') AS content_sha256
           FROM files f JOIN storage_blobs b ON b.id = f.blob_id
           WHERE f.id = $1 AND f.user_id = $2`,
          [body.file_id, userId]
        )
      ).rows[0];
      if (!f) throw new ApiError('FILE_NOT_FOUND');
      if (f.status !== 'active') throw new ApiError('UPLOAD_EXPIRED', 'Upload already finalized or aborted');

      // Verify the uploaded bytes actually hash to the content hash the client
      // declared at /upload/initiate. Without this, a client can declare hash H
      // but upload different bytes, poisoning content-addressed storage (and any
      // future dedup that trusts that hash). We stream the object once to get
      // both its real SHA-256 and byte length.
      let actual: { sha256hex: string; size: number };
      try {
        actual = await hashObject(f.storage_key);
      } catch {
        throw new ApiError('UPLOAD_EXPIRED', 'Upload not found in storage');
      }
      if (actual.size !== Number(f.size_bytes)) {
        await failUpload(db, f, 'size mismatch');
        throw new ApiError('HASH_MISMATCH', 'Uploaded size does not match the declared size');
      }
      if (actual.sha256hex !== f.content_sha256) {
        await failUpload(db, f, 'hash mismatch');
        throw new ApiError('HASH_MISMATCH', 'Uploaded bytes do not match the declared content hash');
      }

      await db.query(
        `UPDATE upload_jobs SET status='completed', completed_at=now(), bytes_received=$2 WHERE file_id=$1`,
        [body.file_id, f.size_bytes]
      );

      // Always scan, regardless of the client_encrypted flag. The flag is
      // client-supplied and unverified; treating it as a scan bypass let anyone
      // upload malware and share it just by claiming it was client-encrypted.
      // Scanning genuinely-encrypted bytes is harmless (ciphertext reads clean).
      await queues.scan.add('scan', { fileId: f.id, blobId: f.blob_id }, SCAN_JOB_OPTS);
      // Advance pending -> queued so the UI shows "scanning" rather than a
      // perpetual "pending" until the worker posts a terminal verdict.
      await db.query(`UPDATE files SET scan_status='queued' WHERE id=$1 AND scan_status='pending'`, [f.id]);
      f.scan_status = 'queued';
      if (!f.client_encrypted && f.mime_type.startsWith('image/')) {
        await queues.thumbnail.add('gen', { fileId: f.id, blobId: f.blob_id });
      }

      await audit(db, {
        event_type: 'file.upload',
        actor_user_id: userId,
        file_id: f.id,
        file_name: f.original_filename,
        file_size_bytes: f.size_bytes,
      });

      return fileMeta(f);
    });
  });

  // ---- Get metadata + content_url ------------------------------------------
  app.get('/:id', async (req) => {
    app.requireScope(req, 'files:read');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const f = await loadFile(db, id);
      // Authoritative render gate: re-derive renderability live (format + current
      // size limit + not encrypted) and only mint a content URL when it passes,
      // is active, and has cleared scanning. The client's list-time hint is never
      // trusted here.
      const rc = (
        await db.query(`SELECT is_renderable($1,$2,$3) AS ok, render_category($1) AS category`,
          [f.mime_type, f.size_bytes, f.client_encrypted])
      ).rows[0];
      let content_url: string | null = null;
      let render_category: string | null = null;
      if (rc.ok && f.status === 'active' && SCAN_OK.includes(f.scan_status)) {
        content_url = await presignGet(f.storage_key, 300);
        render_category = rc.category;
      }
      await audit(db, { event_type: 'file.download', actor_user_id: userId, file_id: f.id, file_name: f.original_filename });
      return { ...fileMeta(f), content_url, render_category };
    });
  });

  // ---- Download gate (metadata only) ---------------------------------------
  app.get('/:id/download', async (req) => {
    app.requireScope(req, 'files:download');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const f = await loadFile(db, id);
      const can_download = f.status === 'active' && SCAN_OK.includes(f.scan_status);
      const is_renderable = (
        await db.query(`SELECT is_renderable($1,$2,$3) AS ok`, [f.mime_type, f.size_bytes, f.client_encrypted])
      ).rows[0].ok;
      return { can_download, is_renderable, scan_status: f.scan_status };
    });
  });

  // ---- Issue one-time download token ---------------------------------------
  app.post('/:id/download-link', async (req) => {
    app.requireScope(req, 'files:download');
    const { userId, actorType, apiKeyId } = req.auth!;
    const id = (req.params as any).id;
    if (!(await rateLimit(`rl:dltoken:${userId}`, 30, 60))) throw new ApiError('RATE_LIMITED');
    const body = parse(
      z.object({ bind_ip: z.boolean().default(false), ttl_seconds: z.number().int().min(60).max(86400).optional() }),
      req.body ?? {}
    );
    return withUser(userId, async (db) => {
      const f = await loadFile(db, id);
      if (f.status !== 'active') throw new ApiError('FILE_NOT_FOUND');
      if (!SCAN_OK.includes(f.scan_status)) {
        throw new ApiError(f.scan_status === 'infected' ? 'FILE_INFECTED' : 'FILE_SCAN_PENDING');
      }
      const raw = randomToken(32);
      const ttl = body.ttl_seconds ?? 3600;
      await db.query(
        `INSERT INTO file_download_tokens
           (file_id, user_id, token_sha256, issued_by_actor, issued_by_api_key_id, bind_ip, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6, now() + ($7||' seconds')::interval)`,
        [f.id, userId, sha256(raw), actorType === 'api_key' ? 'api_key' : 'user', apiKeyId ?? null,
         body.bind_ip ? clientIp(req) : null, String(ttl)]
      );
      await audit(db, { event_type: 'download_link.issued', actor_user_id: userId, file_id: f.id });
      return {
        token: raw,
        url: `${config.apiBaseUrl}/download/${raw}`,
        expires_at: new Date(Date.now() + ttl * 1000).toISOString(),
      };
    });
  });

  // ---- Soft delete ---------------------------------------------------------
  app.delete('/:id', async (req, reply) => {
    app.requireScope(req, 'files:delete');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE files SET status='soft_deleted', deleted_at=now()
         WHERE id=$1 AND user_id=$2 AND status='active' RETURNING original_filename`,
        [id, userId]
      );
      if (r.rows.length === 0) throw new ApiError('FILE_NOT_FOUND');
      await audit(db, { event_type: 'file.delete', actor_user_id: userId, file_id: id, file_name: r.rows[0].original_filename });
    });
    return reply.status(204).send();
  });

  // ---- Restore -------------------------------------------------------------
  app.post('/:id/restore', async (req) => {
    app.requireScope(req, 'files:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE files SET status='active', deleted_at=NULL
         WHERE id=$1 AND user_id=$2 AND status='soft_deleted'
           AND deleted_at > now() - (SELECT (config_int('purge_retention_days')||' days')::interval)
         RETURNING id`,
        [id, userId]
      );
      if (r.rows.length === 0) throw new ApiError('FILE_NOT_FOUND', 'File not restorable');
      await audit(db, { event_type: 'file.restore', actor_user_id: userId, file_id: id });
      const f = await loadFile(db, id);
      return fileMeta(f);
    });
  });

  // ---- Move between personal storage and a pool ----------------------------
  app.post('/:id/move', async (req) => {
    app.requireScope(req, 'files:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(z.object({ pool_id: z.string().uuid().nullable() }), req.body);
    try {
      await sysQuery(`SELECT move_file_to_pool($1,$2,$3)`, [userId, id, body.pool_id]);
    } catch (e: any) {
      const m = String(e.message);
      if (m.includes('not found')) throw new ApiError('FILE_NOT_FOUND');
      if (m.includes('not a pool member')) throw new ApiError('FORBIDDEN', 'Not a member of this pool');
      if (m.includes('quota_exceeded')) {
        throw new ApiError('QUOTA_EXCEEDED', 'Move would exceed the destination storage quota');
      }
      if (m.includes('not active')) throw new ApiError('VALIDATION_ERROR', 'Only active files can be moved');
      throw e;
    }
    return withUser(userId, async (db) => fileMeta(await loadFile(db, id)));
  });

  // ---- Thumbnail -----------------------------------------------------------
  app.get('/:id/thumbnail', async (req) => {
    app.requireScope(req, 'files:read');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const variant = ((req.query as any)?.variant as string) ?? '400w';
    return withUser(userId, async (db) => {
      await loadFile(db, id); // ownership / RLS check
      const t = (
        await db.query(
          `SELECT b.storage_key, t.width, t.height, t.format
           FROM file_thumbnails t JOIN storage_blobs b ON b.id = t.blob_id
           WHERE t.file_id = $1 AND t.variant = $2`,
          [id, variant]
        )
      ).rows[0];
      if (!t) return { thumbnail_url: null, pending: true };
      return { thumbnail_url: await presignGet(t.storage_key, 300), width: t.width, height: t.height };
    });
  });

  // ---- On-the-fly transform (cached) ---------------------------------------
  app.get('/:id/transform', async (req) => {
    app.requireScope(req, 'files:read');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const q = parse(
      z.object({
        w: z.coerce.number().int().min(1).max(4000).optional(),
        h: z.coerce.number().int().min(1).max(4000).optional(),
        format: z.enum(['webp', 'jpeg', 'png', 'avif']).default('webp'),
        q: z.coerce.number().int().min(1).max(100).default(85),
        fit: z.enum(['cover', 'contain', 'fill', 'inside', 'outside']).default('cover'),
      }),
      req.query
    );
    const canonical = JSON.stringify({ w: q.w ?? null, h: q.h ?? null, format: q.format, q: q.q, fit: q.fit });
    const paramsHash = sha256(canonical);

    return withUser(userId, async (db) => {
      const f = await loadFile(db, id);
      const renderable = (
        await db.query(`SELECT is_renderable($1,$2,$3) AS ok`, [f.mime_type, f.size_bytes, f.client_encrypted])
      ).rows[0].ok;
      if (!renderable || f.client_encrypted || !f.mime_type.startsWith('image/')) {
        throw new ApiError('VALIDATION_ERROR', 'Transforms are only available for unencrypted images within the render size limit');
      }
      const cached = (
        await db.query(
          `SELECT b.storage_key FROM transform_cache t JOIN storage_blobs b ON b.id=t.blob_id
           WHERE t.file_id=$1 AND t.params_hash=$2`,
          [id, paramsHash]
        )
      ).rows[0];
      if (cached) {
        await db.query(`UPDATE transform_cache SET last_accessed_at=now() WHERE file_id=$1 AND params_hash=$2`, [
          id,
          paramsHash,
        ]);
        return { url: await presignGet(cached.storage_key, 300) };
      }

      // Generate, store as a new blob, cache.
      const src = await getObjectBuffer(f.storage_key);
      let img = sharp(src).resize({ width: q.w, height: q.h, fit: q.fit });
      img = q.format === 'jpeg' ? img.jpeg({ quality: q.q }) : q.format === 'png' ? img.png() : q.format === 'avif' ? img.avif({ quality: q.q }) : img.webp({ quality: q.q });
      const out = await img.toBuffer();
      const key = `transforms/${id}/${paramsHash.toString('hex')}.${q.format}`;
      await putObjectBuffer(key, out, `image/${q.format}`);
      const blob = (
        await db.query(
          `INSERT INTO storage_blobs (content_sha256, size_bytes, storage_bucket, storage_key, status, ref_count)
           VALUES ($1,$2,$3,$4,'active',1) RETURNING id`,
          [sha256(out), out.length, bucket, key]
        )
      ).rows[0];
      await db.query(
        `INSERT INTO transform_cache (file_id, params_hash, params, blob_id, size_bytes)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (file_id, params_hash) DO NOTHING`,
        [id, paramsHash, canonical, blob.id, out.length]
      );
      return { url: await presignGet(key, 300) };
    });
  });
}

// ---- helpers ---------------------------------------------------------------
/**
 * Abort a verification-failed upload: soft-delete the file (the quota trigger
 * fires on the status change and refunds the bytes), mark the job failed, and
 * drop the bad object from storage. The orphaned blob is reclaimed by the
 * normal purge/blob-sweep lifecycle.
 */
async function failUpload(db: any, f: any, reason: string) {
  await db.query(
    `UPDATE files SET status='soft_deleted', deleted_at=now(), scan_status='error' WHERE id=$1`,
    [f.id]
  );
  await db.query(
    `UPDATE upload_jobs SET status='failed', failed_at=now(), error_message=$2 WHERE file_id=$1`,
    [f.id, reason]
  );
  await deleteObject(f.storage_key).catch(() => {});
}

/**
 * Client-facing render hint: the current size limit + the renderable-format →
 * viewer-category map. The client uses it to flag which files are previewable
 * and pick a viewer; the backend still re-checks before issuing any render URL.
 */
async function renderDescriptor(db: any) {
  const lim = (await db.query(`SELECT config_int('max_render_bytes') AS n`)).rows[0].n;
  const fmts = await db.query(`SELECT mime_type, category FROM renderable_formats`);
  const categories: Record<string, string> = {};
  for (const r of fmts.rows) categories[r.mime_type] = r.category;
  return { max_render_bytes: Number(lim), categories };
}

async function loadFile(db: any, id: string) {
  const f = (
    await db.query(
      `SELECT f.*, b.size_bytes, b.storage_key, encode(b.content_sha256,'hex') AS content_sha256
       FROM files f JOIN storage_blobs b ON b.id = f.blob_id WHERE f.id = $1`,
      [id]
    )
  ).rows[0];
  if (!f) throw new ApiError('FILE_NOT_FOUND');
  return f;
}

function fileMeta(f: any) {
  return {
    id: f.id,
    original_filename: f.original_filename,
    stored_filename: f.stored_filename,
    mime_type: f.mime_type,
    file_extension: f.file_extension,
    size_bytes: Number(f.size_bytes),
    client_encrypted: f.client_encrypted,
    scan_status: f.scan_status,
    folder_id: f.folder_id,
    pool_id: f.pool_id,
    content_sha256: f.content_sha256,
    status: f.status,
    created_at: f.created_at,
  };
}
