/**
 * Background workers (PRODUCT_SPEC §17). Run with: npm run dev:workers
 *
 * BullMQ-driven: thumbnail, scan, webhook-deliver, export-gen.
 * Cron-driven (setInterval here for simplicity): transform-evict, blob-sweep,
 * purge-files, purge-accounts, audit-checkpoint, partition-maintenance.
 *
 * Workers connect with a BYPASSRLS role because they operate across tenants.
 */
import { Worker } from 'bullmq';
import pg from 'pg';
import IORedis from 'ioredis';
import archiver from 'archiver';
import sharp from 'sharp';
import { PassThrough } from 'node:stream';
import { config } from '../config.js';
import { redis } from '../lib/redis.js';
import { sha256, sha256hex, decryptSecret, hmacSha256Hex } from '../lib/crypto.js';
import {
  getObjectBuffer,
  getObjectStream,
  putObjectBuffer,
  deleteObject,
  presignGet,
  bucket,
} from '../lib/s3.js';
import { scanStream } from '../lib/scan.js';
import { sendEmail } from '../lib/email.js';
import { s3 } from '../lib/s3.js';
import { Upload } from '@aws-sdk/lib-storage';

const { Pool } = pg;
const db = new Pool({ connectionString: config.databaseWorkerUrl, max: 10 });
// Cast: BullMQ bundles its own ioredis types but accepts a top-level instance.
const connection = redis as any;
const q = (text: string, params?: any[]) => db.query(text, params);

// ---- thumbnail -------------------------------------------------------------
new Worker(
  'thumbnail',
  async (job) => {
    const { fileId, blobId } = job.data;
    const blob = (await q(`SELECT storage_key, content_sha256 FROM storage_blobs WHERE id=$1`, [blobId])).rows[0];
    if (!blob) return;
    const src = await getObjectBuffer(blob.storage_key);
    for (const width of [400, 800, 1200]) {
      const variant = `${width}w`;
      const exists = await q(`SELECT 1 FROM file_thumbnails WHERE file_id=$1 AND variant=$2`, [fileId, variant]);
      if (exists.rows.length) continue;
      const out = await sharp(src).resize({ width, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      const meta = await sharp(out).metadata();
      const key = `thumbs/${fileId}/${variant}.webp`;
      await putObjectBuffer(key, out, 'image/webp');
      const tBlob = (
        await q(
          `INSERT INTO storage_blobs (content_sha256, size_bytes, storage_bucket, storage_key, status, ref_count)
           VALUES ($1,$2,$3,$4,'active',1) RETURNING id`,
          [sha256(out), out.length, bucket, key]
        )
      ).rows[0];
      await q(
        `INSERT INTO file_thumbnails (file_id, blob_id, variant, width, height, format, size_bytes)
         VALUES ($1,$2,$3,$4,$5,'webp',$6) ON CONFLICT (file_id, variant) DO NOTHING`,
        [fileId, tBlob.id, variant, meta.width ?? width, meta.height ?? width, out.length]
      );
    }
  },
  { connection }
);

// ---- scan ------------------------------------------------------------------
const scanWorker = new Worker(
  'scan',
  async (job) => {
    const { fileId, blobId } = job.data;
    // Dedup: inherit an existing clean verdict for this blob.
    const prior = await q(`SELECT verdict FROM file_scan_results WHERE blob_id=$1 AND verdict='clean' LIMIT 1`, [blobId]);
    let verdict: 'clean' | 'infected' = 'clean';
    let threat: string | null = null;
    let engine = 'inherited';
    let raw: string | undefined;
    if (prior.rows.length === 0) {
      const blob = (await q(`SELECT storage_key FROM storage_blobs WHERE id=$1`, [blobId])).rows[0];
      if (!blob) return; // blob gone (purged) — nothing to scan
      const stream = await getObjectStream(blob.storage_key);
      const result = await scanStream(stream);
      engine = result.engine;
      raw = result.raw;
      if (result.verdict === 'error') {
        // Transient/engine error: don't record a verdict, throw so BullMQ
        // retries with backoff. Stay 'queued' across retries (the UI keeps
        // polling); only fall to 'error' once retries are exhausted.
        const maxAttempts = (job.opts?.attempts as number) ?? 1;
        const isFinal = (job.attemptsMade ?? 0) + 1 >= maxAttempts;
        await q(`UPDATE files SET scan_status=$2 WHERE id=$1`, [fileId, isFinal ? 'error' : 'queued']);
        throw new Error(`scan engine error for blob ${blobId}: ${result.raw ?? 'unknown'}`);
      }
      verdict = result.verdict;
      threat = result.threat;
    }
    await q(
      `INSERT INTO file_scan_results (file_id, blob_id, engine, verdict, threat_name, raw_result)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [fileId, blobId, engine, verdict, threat, raw ? JSON.stringify({ output: raw }) : null]
    );
    if (verdict === 'infected') {
      const f = (
        await q(
          `UPDATE files SET scan_status='infected', status='soft_deleted', deleted_at=now()
           WHERE id=$1 RETURNING user_id, original_filename`,
          [fileId]
        )
      ).rows[0];
      await q(
        `INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id, file_id, file_name)
         VALUES ('file.scan_infected','system',$1,$1,$2,$3)`,
        [f.user_id, fileId, f.original_filename]
      );
      const email = (await q(`SELECT email FROM users WHERE id=$1`, [f.user_id])).rows[0]?.email;
      if (email) await sendEmail(email, 'File flagged by malware scan', `Your file "${f.original_filename}" was flagged and removed.`);
    } else {
      await q(`UPDATE files SET scan_status='clean' WHERE id=$1`, [fileId]);
      await q(
        `INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id, file_id)
         SELECT 'file.scan_clean','system',user_id,user_id,$1 FROM files WHERE id=$1`,
        [fileId]
      );
    }
  },
  { connection }
);

// Safety net: if a scan job throws all the way out (e.g. S3 read error) and
// exhausts its retries, mark the file 'error' so it never hangs on 'queued'.
scanWorker.on('failed', async (job, err) => {
  if (!job) return;
  const maxAttempts = (job.opts?.attempts as number) ?? 1;
  if ((job.attemptsMade ?? 0) >= maxAttempts) {
    await q(`UPDATE files SET scan_status='error' WHERE id=$1 AND scan_status IN ('pending','queued')`, [
      job.data.fileId,
    ]).catch(() => {});
    console.error(`[scan] job ${job.id} permanently failed:`, err?.message);
  }
});

// ---- webhook dispatch (NOTIFY -> per-endpoint jobs) ------------------------
const sub = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
sub.subscribe('webhook:dispatch');
sub.on('message', async (_ch, raw) => {
  try {
    const evt = JSON.parse(raw);
    if (!evt.subject_user_id) return;
    const endpoints = await q(
      `SELECT e.id FROM webhook_endpoints e
       JOIN webhook_subscriptions s ON s.endpoint_id=e.id
       WHERE e.user_id=$1 AND s.event_type=$2 AND e.enabled=true`,
      [evt.subject_user_id, evt.event_type]
    );
    for (const e of endpoints.rows) {
      await deliverQueue.add('deliver', { endpointId: e.id, eventType: evt.event_type, data: evt.data });
    }
  } catch (e) {
    console.error('[webhook dispatch]', e);
  }
});

import { Queue } from 'bullmq';
const deliverQueue = new Queue('webhook-deliver', { connection });

new Worker(
  'webhook-deliver',
  async (job) => {
    const { endpointId, eventType, data, ping } = job.data;
    const e = (await q(`SELECT url, encrypted_secret FROM webhook_endpoints WHERE id=$1 AND enabled=true`, [endpointId])).rows[0];
    if (!e) return;
    const payload = {
      id: job.id,
      type: ping ? 'ping' : eventType,
      created_at: new Date().toISOString(),
      data: ping ? { message: 'pong' } : data,
    };
    const secret = decryptSecret(e.encrypted_secret);
    const body = JSON.stringify(payload);
    const sig = hmacSha256Hex(secret, body);

    let status = 0;
    let respBody = '';
    try {
      const res = await fetch(e.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Signature-256': `sha256=${sig}`,
          'X-Delivery-ID': String(job.id),
        },
        body,
        signal: AbortSignal.timeout(10000),
      });
      status = res.status;
      respBody = (await res.text()).slice(0, 2000);
    } catch (err: any) {
      respBody = String(err?.message ?? err);
    }
    const delivered = status >= 200 && status < 300;
    const attempt = (job.attemptsMade ?? 0) + 1;
    const backoff = [60, 300, 1800, 7200, 43200][Math.min(attempt - 1, 4)];
    await q(
      `INSERT INTO webhook_deliveries (endpoint_id, event_type, payload, attempt_count, response_status, response_body, delivered_at, next_retry_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        endpointId,
        ping ? 'webhook.created' : eventType,
        JSON.stringify(payload),
        attempt,
        status || null,
        respBody,
        delivered ? new Date() : null,
        delivered ? null : new Date(Date.now() + backoff * 1000),
      ]
    );
    if (!delivered) {
      if (attempt >= 5) {
        await q(
          `INSERT INTO audit_log (event_type, actor_type, subject_user_id)
           SELECT 'webhook.delivery_failed','system',user_id FROM webhook_endpoints WHERE id=$1`,
          [endpointId]
        );
      }
      throw new Error(`webhook delivery failed: ${status}`);
    }
  },
  { connection, attempts: 5, backoff: { type: 'fixed', delay: 60000 } } as any
);

// ---- export-gen ------------------------------------------------------------
new Worker(
  'export-gen',
  async (job) => {
    const { exportId, userId } = job.data;
    const account = (await q(`SELECT id, email, display_name, created_at FROM users WHERE id=$1`, [userId])).rows[0];
    const files = (
      await q(
        `SELECT f.id, f.original_filename, f.mime_type, b.size_bytes, encode(b.content_sha256,'hex') AS sha256, b.storage_key
         FROM files f JOIN storage_blobs b ON b.id=f.blob_id WHERE f.user_id=$1`,
        [userId]
      )
    ).rows;
    const auditRows = (await q(`SELECT * FROM audit_log WHERE actor_user_id=$1 OR subject_user_id=$1`, [userId])).rows;

    const archive = archiver('zip', { zlib: { level: 9 } });
    const pass = new PassThrough();
    const key = `exports/${userId}/${exportId}.zip`;
    const upload = new Upload({ client: s3, params: { Bucket: bucket, Key: key, Body: pass, ContentType: 'application/zip' } });
    archive.pipe(pass);

    archive.append(JSON.stringify(account, null, 2), { name: 'account.json' });
    archive.append(JSON.stringify(files.map(({ storage_key, ...f }: any) => f), null, 2), { name: 'files.json' });
    archive.append(JSON.stringify(auditRows, null, 2), { name: 'audit.json' });
    for (const f of files) {
      try {
        const buf = await getObjectBuffer(f.storage_key);
        archive.append(buf, { name: `files/${f.id}_${f.original_filename}` });
      } catch {
        /* skip missing bytes */
      }
    }
    await archive.finalize();
    await upload.done();

    await q(
      `UPDATE data_export_requests
       SET status='ready', completed_at=now(),
           expires_at = now() + (config_int('export_ttl_sec')||' seconds')::interval,
           export_s3_key=$2
       WHERE id=$1`,
      [exportId, key]
    );
    await q(
      `INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id)
       VALUES ('export.completed','system',$1,$1)`,
      [userId]
    );
  },
  { connection }
);

// ---- cron jobs -------------------------------------------------------------
function cron(name: string, ms: number, fn: () => Promise<void>) {
  const run = () => fn().catch((e) => console.error(`[${name}]`, e));
  setInterval(run, ms);
  console.log(`• cron scheduled: ${name} every ${Math.round(ms / 1000)}s`);
}

// transform-evict: drop cache entries idle > 7 days + their blobs.
cron('transform-evict', 24 * 3600_000, async () => {
  const rows = (
    await q(
      `DELETE FROM transform_cache WHERE last_accessed_at < now() - interval '7 days'
       RETURNING blob_id`
    )
  ).rows;
  for (const r of rows) {
    const b = (await q(`UPDATE storage_blobs SET status='purged', purged_at=now() WHERE id=$1 RETURNING storage_key`, [r.blob_id])).rows[0];
    if (b) await deleteObject(b.storage_key).catch(() => {});
  }
});

// blob-sweep: orphan + purge ref_count=0 blobs and delete S3 objects.
cron('blob-sweep', 3600_000, async () => {
  const rows = (
    await q(
      `UPDATE storage_blobs SET status='purged', purged_at=now()
       WHERE ref_count=0 AND status='active' RETURNING storage_key`
    )
  ).rows;
  for (const r of rows) await deleteObject(r.storage_key).catch(() => {});
  if (rows.length) console.log(`[blob-sweep] purged ${rows.length} blobs`);
});

// purge-files: hard-delete soft-deleted files past retention (fires refcount trigger).
cron('purge-files', 24 * 3600_000, async () => {
  const r = await q(
    `DELETE FROM files
     WHERE status='soft_deleted'
       AND deleted_at < now() - (config_int('purge_retention_days')||' days')::interval`
  );
  if (r.rowCount) console.log(`[purge-files] purged ${r.rowCount} files`);
});

// purge-accounts: hard-delete soft-deleted users past purge window.
cron('purge-accounts', 24 * 3600_000, async () => {
  const r = await q(`DELETE FROM users WHERE status='soft_deleted' AND purge_scheduled_at < now()`);
  if (r.rowCount) console.log(`[purge-accounts] purged ${r.rowCount} accounts`);
});

// audit-checkpoint: batch new audit rows, hash, anchor (stubbed external_ref).
cron('audit-checkpoint', 300_000, async () => {
  const last = (await q(`SELECT COALESCE(MAX(to_audit_id),0) AS last FROM external_audit_checkpoints`)).rows[0].last;
  const batch = (
    await q(
      `SELECT id, event_type, actor_type, actor_user_id, subject_user_id, file_id, file_name,
              file_size_bytes, payment_id, pool_id, detail, created_at
       FROM audit_log WHERE id > $1 ORDER BY id ASC LIMIT 1000`,
      [last]
    )
  ).rows;
  if (batch.length === 0) return;
  const canonical = JSON.stringify(batch);
  const digest = sha256(canonical);
  await q(
    `INSERT INTO external_audit_checkpoints (from_audit_id, to_audit_id, row_count, batch_sha256, external_ref)
     VALUES ($1,$2,$3,$4,$5)`,
    [batch[0].id, batch[batch.length - 1].id, batch.length, digest, `local:${sha256hex(canonical).slice(0, 16)}`]
  );
  console.log(`[audit-checkpoint] anchored ${batch.length} rows`);
});

// partition-maintenance: ensure current + next month partitions exist.
cron('partition-maintenance', 24 * 3600_000, async () => {
  const now = new Date();
  for (const d of [now, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))]) {
    const y = d.getUTCFullYear();
    const m = d.getUTCMonth();
    const pad = (n: number) => String(n + 1).padStart(2, '0');
    const nx = new Date(Date.UTC(y, m + 1, 1));
    const from = `${y}-${pad(m)}-01`;
    const to = `${nx.getUTCFullYear()}-${String(nx.getUTCMonth() + 1).padStart(2, '0')}-01`;
    for (const base of ['audit_log', 'share_link_accesses']) {
      await q(
        `CREATE TABLE IF NOT EXISTS ${base}_${y}_${pad(m)} PARTITION OF ${base} FOR VALUES FROM ('${from}') TO ('${to}')`
      ).catch(() => {});
    }
  }
});

console.log('✓ workers started');
