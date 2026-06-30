import type { FastifyInstance } from 'fastify';
import bcrypt from 'bcryptjs';
import { sysQuery } from '../db.js';
import { clientIp } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { sha256 } from '../lib/crypto.js';
import { presignGet } from '../lib/s3.js';

export default async function publicRoutes(app: FastifyInstance) {
  // ---- One-time download token (token IS the credential; no auth) ----------
  app.get('/download/:token', async (req, reply) => {
    const raw = (req.params as any).token as string;
    const ip = clientIp(req);
    const fileId = (await sysQuery(`SELECT consume_download_token($1,$2) AS id`, [sha256(raw), ip])).rows[0].id;
    if (!fileId) throw new ApiError('TOKEN_CONSUMED', 'Download link invalid, expired or already used');
    const meta = (await sysQuery(`SELECT * FROM share_public_meta($1)`, [fileId])).rows[0];
    if (!meta) throw new ApiError('FILE_NOT_FOUND');
    const url = await presignGet(meta.storage_key, 30, meta.original_filename);
    return reply.redirect(url, 302);
  });

  // ---- Public shareable link -----------------------------------------------
  app.get('/s/:token', async (req) => {
    const raw = (req.params as any).token as string;
    const r = (await sysQuery(`SELECT * FROM share_link_password_hash($1)`, [sha256(raw)])).rows[0];
    if (!r) throw new ApiError('LINK_REVOKED', 'Link not found, revoked or expired');
    return { exists: true, password_required: r.password_hash !== null, allow_download: r.allow_download };
  });

  app.post('/s/:token/verify', async (req) => {
    const raw = (req.params as any).token as string;
    const body = (req.body as any) ?? {};
    const r = (await sysQuery(`SELECT * FROM share_link_password_hash($1)`, [sha256(raw)])).rows[0];
    if (!r) throw new ApiError('LINK_REVOKED');
    if (r.password_hash && !(await bcrypt.compare(String(body.password ?? ''), r.password_hash)))
      throw new ApiError('WRONG_PASSWORD');
    return { ok: true };
  });

  // Validate + record access, return metadata (+ content/download URLs).
  app.post('/s/:token/access', async (req) => {
    const raw = (req.params as any).token as string;
    const body = (req.body as any) ?? {};
    const hash = sha256(raw);
    const ip = clientIp(req);

    const meta0 = (await sysQuery(`SELECT * FROM share_link_password_hash($1)`, [hash])).rows[0];
    if (!meta0) throw new ApiError('LINK_REVOKED', 'Link not found, revoked or expired');
    if (meta0.password_hash && !(await bcrypt.compare(String(body.password ?? ''), meta0.password_hash)))
      throw new ApiError('WRONG_PASSWORD');

    const fileId = (
      await sysQuery(`SELECT validate_shareable_link($1,$2,$3) AS id`, [hash, ip, req.headers['user-agent'] ?? null])
    ).rows[0].id;
    if (!fileId) throw new ApiError('LINK_MAXED', 'Link is no longer available (expired or usage limit reached)');

    const meta = (await sysQuery(`SELECT * FROM share_public_meta($1)`, [fileId])).rows[0];
    // share_public_meta returns no row unless the file is active and has passed
    // scanning. Don't hand out content for a pending/infected/removed file.
    if (!meta) throw new ApiError('FILE_SCAN_PENDING', 'This file is not available yet (pending malware scan) or has been removed');
    const out: any = {
      file: {
        id: meta.file_id,
        filename: meta.original_filename,
        size_bytes: Number(meta.size_bytes),
        mime_type: meta.mime_type,
        is_renderable: meta.is_renderable,
        uploader_name: meta.uploader_name,
      },
      allow_download: meta0.allow_download,
    };
    if (meta.is_renderable) out.content_url = await presignGet(meta.storage_key, 300);
    if (meta0.allow_download) out.download_url = await presignGet(meta.storage_key, 300, meta.original_filename);
    return out;
  });

  app.post('/s/:token/download', async (req) => {
    const raw = (req.params as any).token as string;
    const hash = sha256(raw);
    const ip = clientIp(req);
    const meta0 = (await sysQuery(`SELECT * FROM share_link_password_hash($1)`, [hash])).rows[0];
    if (!meta0) throw new ApiError('LINK_REVOKED');
    if (!meta0.allow_download) throw new ApiError('FORBIDDEN', 'Downloads are disabled for this link');
    const fileId = (
      await sysQuery(`SELECT validate_shareable_link($1,$2,$3) AS id`, [hash, ip, req.headers['user-agent'] ?? null])
    ).rows[0].id;
    if (!fileId) throw new ApiError('LINK_MAXED');
    const meta = (await sysQuery(`SELECT * FROM share_public_meta($1)`, [fileId])).rows[0];
    if (!meta) throw new ApiError('FILE_SCAN_PENDING', 'This file is not available yet (pending malware scan) or has been removed');
    return { download_url: await presignGet(meta.storage_key, 120, meta.original_filename) };
  });

  // ---- Public gallery ------------------------------------------------------
  app.get('/g/:slug', async (req) => {
    const slug = (req.params as any).slug as string;
    const password = (req.query as any)?.password as string | undefined;
    const g = (await sysQuery(`SELECT * FROM gallery_public_meta($1)`, [slug])).rows[0];
    if (!g) throw new ApiError('NOT_FOUND', 'Gallery not found');
    if (g.password_hash) {
      if (!password || !(await bcrypt.compare(password, g.password_hash)))
        return { password_required: true, title: g.title };
    }
    const files = (await sysQuery(`SELECT * FROM gallery_public_files($1)`, [g.id])).rows;
    const items = await Promise.all(
      files.map(async (f: any) => ({
        file_id: f.file_id,
        caption: f.caption,
        position: f.position,
        // Public galleries expose a presigned render URL, never the storage key.
        image_url: await presignGet(f.storage_key, 600),
      }))
    );
    return { gallery: { title: g.title, description: g.description }, files: items };
  });
}
