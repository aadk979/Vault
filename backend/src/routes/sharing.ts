import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { withUser, sysQuery } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { config } from '../config.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';

export default async function sharingRoutes(app: FastifyInstance) {
  // ---- Shareable links -----------------------------------------------------
  app.get('/files/:id/share/links', async (req) => {
    app.requireScope(req, 'shares:read');
    const { userId } = req.auth!;
    const fileId = (req.params as any).id;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT id, label, max_uses, allow_download, expires_at, revoked_at, created_at,
                (password_hash IS NOT NULL) AS password_protected,
                (SELECT count(*)::int FROM share_link_accesses WHERE link_id=shareable_links.id) AS use_count
         FROM shareable_links WHERE file_id=$1 AND user_id=$2 ORDER BY created_at DESC`,
        [fileId, userId]
      );
      return { links: r.rows };
    });
  });

  app.post('/files/:id/share/link', async (req, reply) => {
    app.requireScope(req, 'shares:write');
    const { userId } = req.auth!;
    const fileId = (req.params as any).id;
    const body = parse(
      z.object({
        expires_at: z.string().datetime().optional(),
        max_uses: z.number().int().min(1).optional(),
        password: z.string().min(1).optional(),
        label: z.string().max(120).optional(),
        allow_download: z.boolean().default(true),
      }),
      req.body ?? {}
    );
    const raw = randomToken(24);
    const out = await withUser(userId, async (db) => {
      // Verify the file belongs to the caller.
      const owns = await db.query(`SELECT 1 FROM files WHERE id=$1 AND user_id=$2`, [fileId, userId]);
      if (owns.rows.length === 0) throw new ApiError('FILE_NOT_FOUND');

      const r = await db.query(
        `INSERT INTO shareable_links
           (file_id, user_id, token_sha256, label, password_hash, max_uses, allow_download, expires_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [
          fileId,
          userId,
          sha256(raw),
          body.label ?? null,
          body.password ? await bcrypt.hash(body.password, config.security.bcryptRounds) : null,
          body.max_uses ?? null,
          body.allow_download,
          body.expires_at ?? null,
        ]
      );
      await audit(db, { event_type: 'share_link.created', actor_user_id: userId, file_id: fileId });
      return r.rows[0];
    });
    return reply.status(201).send({
      id: out.id,
      token: raw,
      url: `${config.appPublicUrl}/share?t=${raw}`,
      allow_download: body.allow_download,
    });
  });

  app.delete('/share/links/:id', async (req, reply) => {
    app.requireScope(req, 'shares:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE shareable_links SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING file_id`,
        [id, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      await audit(db, { event_type: 'share_link.revoked', actor_user_id: userId, file_id: r.rows[0].file_id });
    });
    return reply.status(204).send();
  });

  // ---- User-to-user shares -------------------------------------------------
  app.post('/files/:id/share/user', async (req, reply) => {
    app.requireScope(req, 'shares:write');
    const { userId } = req.auth!;
    const fileId = (req.params as any).id;
    const body = parse(
      z.object({ email: z.string().email(), expires_at: z.string().datetime().optional(), note: z.string().max(280).optional() }),
      req.body
    );
    const recipient = (await sysQuery(`SELECT find_active_user_by_email($1) AS id`, [body.email])).rows[0].id;
    if (!recipient) throw new ApiError('NOT_FOUND', 'No active user with that email');
    const share = await withUser(userId, async (db) => {
      try {
        const r = await db.query(
          `INSERT INTO file_shares (file_id, owner_id, recipient_id, expires_at, note)
           VALUES ($1,$2,$3,$4,$5) RETURNING id, recipient_id, expires_at`,
          [fileId, userId, recipient, body.expires_at ?? null, body.note ?? null]
        );
        await audit(db, { event_type: 'file_share.created', actor_user_id: userId, file_id: fileId, subject_user_id: recipient });
        return r.rows[0];
      } catch (e: any) {
        if (e?.code === '23505') throw new ApiError('CONFLICT', 'Already shared with that user');
        if (String(e.message).includes('yourself')) throw new ApiError('VALIDATION_ERROR', 'Cannot share with yourself');
        if (String(e.message).includes('does not match') || String(e.message).includes('does not exist'))
          throw new ApiError('FILE_NOT_FOUND');
        throw e;
      }
    });
    return reply.status(201).send({ share });
  });

  app.get('/files/shared-with-me', async (req) => {
    app.requireScope(req, 'shares:read');
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT fs.id AS share_id, fs.note, fs.expires_at, fs.created_at,
                f.id AS file_id, f.original_filename, f.mime_type,
                is_renderable(f.mime_type, b.size_bytes, f.client_encrypted) AS is_renderable,
                f.scan_status, b.size_bytes, u.display_name AS owner_name
         FROM file_shares fs
         JOIN files f ON f.id = fs.file_id
         JOIN storage_blobs b ON b.id = f.blob_id
         JOIN users u ON u.id = fs.owner_id
         WHERE fs.recipient_id=$1 AND fs.revoked_at IS NULL
           AND (fs.expires_at IS NULL OR fs.expires_at > now())
         ORDER BY fs.created_at DESC`,
        [userId]
      );
      return { files: r.rows };
    });
  });

  app.delete('/file-shares/:id', async (req, reply) => {
    app.requireScope(req, 'shares:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE file_shares SET revoked_at=now()
         WHERE id=$1 AND owner_id=$2 AND revoked_at IS NULL RETURNING file_id, recipient_id`,
        [id, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      await audit(db, { event_type: 'file_share.revoked', actor_user_id: userId, file_id: r.rows[0].file_id, subject_user_id: r.rows[0].recipient_id });
    });
    return reply.status(204).send();
  });
}
