import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { withUser } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';

const SLUG = z.string().regex(/^[a-z0-9-]{1,80}$/);

export default async function galleriesRoutes(app: FastifyInstance) {
  app.get('/', async (req) => {
    app.requireScope(req, 'galleries:read');
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT g.id, g.title, g.description, g.slug, g.is_public, g.created_at,
                (SELECT count(*)::int FROM gallery_files gf WHERE gf.gallery_id=g.id) AS file_count
         FROM galleries g WHERE g.user_id=$1 ORDER BY g.created_at DESC`,
        [userId]
      );
      return { galleries: r.rows };
    });
  });

  app.get('/:id', async (req) => {
    app.requireScope(req, 'galleries:read');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const g = (await db.query(`SELECT * FROM galleries WHERE id=$1 AND user_id=$2`, [id, userId])).rows[0];
      if (!g) throw new ApiError('NOT_FOUND');
      const files = await db.query(
        `SELECT gf.file_id, gf.caption, gf.position, f.original_filename,
                is_renderable(f.mime_type, b.size_bytes, f.client_encrypted) AS is_renderable
         FROM gallery_files gf JOIN files f ON f.id=gf.file_id
         JOIN storage_blobs b ON b.id=f.blob_id
         WHERE gf.gallery_id=$1 ORDER BY gf.position`,
        [id]
      );
      return { gallery: { ...g, password_hash: undefined }, files: files.rows };
    });
  });

  app.post('/', async (req, reply) => {
    app.requireScope(req, 'galleries:write');
    const { userId } = req.auth!;
    const body = parse(
      z.object({ title: z.string().min(1).max(120), slug: SLUG, description: z.string().max(500).optional(), is_public: z.boolean().default(false) }),
      req.body
    );
    const gallery = await withUser(userId, async (db) => {
      try {
        const r = await db.query(
          `INSERT INTO galleries (user_id, title, slug, description, is_public)
           VALUES ($1,$2,$3,$4,$5) RETURNING id, title, slug, description, is_public, created_at`,
          [userId, body.title, body.slug, body.description ?? null, body.is_public]
        );
        await audit(db, { event_type: 'gallery.created', actor_user_id: userId, detail: { slug: body.slug } });
        return r.rows[0];
      } catch (e: any) {
        if (e?.code === '23505') throw new ApiError('CONFLICT', 'You already have a gallery with that slug');
        throw e;
      }
    });
    return reply.status(201).send({ gallery });
  });

  app.patch('/:id', async (req) => {
    app.requireScope(req, 'galleries:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(
      z.object({ title: z.string().min(1).max(120).optional(), slug: SLUG.optional(), description: z.string().max(500).nullable().optional() }),
      req.body
    );
    return withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE galleries SET title=COALESCE($2,title), slug=COALESCE($3,slug),
                              description=CASE WHEN $5 THEN $4 ELSE description END
         WHERE id=$1 AND user_id=$6 RETURNING id, title, slug, description, is_public`,
        [id, body.title ?? null, body.slug ?? null, body.description ?? null, body.description !== undefined, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      return { gallery: r.rows[0] };
    });
  });

  app.delete('/:id', async (req, reply) => {
    app.requireScope(req, 'galleries:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const r = await db.query(`DELETE FROM galleries WHERE id=$1 AND user_id=$2 RETURNING id`, [id, userId]);
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      await audit(db, { event_type: 'gallery.deleted', actor_user_id: userId });
    });
    return reply.status(204).send();
  });

  for (const [path, isPublic, ev] of [
    ['/:id/publish', true, 'gallery.published'],
    ['/:id/unpublish', false, 'gallery.unpublished'],
  ] as const) {
    app.post(path, async (req) => {
      app.requireScope(req, 'galleries:write');
      const { userId } = req.auth!;
      const id = (req.params as any).id;
      const body = parse(z.object({ password: z.string().min(1).optional() }), req.body ?? {});
      return withUser(userId, async (db) => {
        const r = await db.query(
          `UPDATE galleries SET is_public=$2,
                                password_hash=CASE WHEN $3::text IS NOT NULL THEN $3 ELSE password_hash END
           WHERE id=$1 AND user_id=$4 RETURNING id, is_public, slug`,
          [id, isPublic, isPublic && body.password ? await bcrypt.hash(body.password, config.security.bcryptRounds) : null, userId]
        );
        if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
        await audit(db, { event_type: ev, actor_user_id: userId });
        return { gallery: r.rows[0], public_url: isPublic ? `${config.appPublicUrl}/gallery?s=${r.rows[0].slug}` : null };
      });
    });
  }

  app.post('/:id/files', async (req) => {
    app.requireScope(req, 'galleries:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(
      z.object({ file_ids: z.array(z.string().uuid()).min(1), positions: z.array(z.number().int()).optional() }),
      req.body
    );
    return withUser(userId, async (db) => {
      for (let i = 0; i < body.file_ids.length; i++) {
        await db.query(
          `INSERT INTO gallery_files (gallery_id, file_id, position) VALUES ($1,$2,$3)
           ON CONFLICT (gallery_id, file_id) DO UPDATE SET position=EXCLUDED.position`,
          [id, body.file_ids[i], body.positions?.[i] ?? i]
        );
      }
      await audit(db, { event_type: 'gallery.file_added', actor_user_id: userId });
      return { ok: true };
    });
  });

  app.patch('/:id/files/:file_id', async (req) => {
    app.requireScope(req, 'galleries:write');
    const { userId } = req.auth!;
    const { id, file_id } = req.params as any;
    const body = parse(z.object({ caption: z.string().max(280).nullable().optional(), position: z.number().int().optional() }), req.body);
    return withUser(userId, async (db) => {
      // RLS gallery_files_self ensures the gallery is the caller's.
      const r = await db.query(
        `UPDATE gallery_files SET caption=COALESCE($3,caption), position=COALESCE($4,position)
         WHERE gallery_id=$1 AND file_id=$2 RETURNING file_id, caption, position`,
        [id, file_id, body.caption ?? null, body.position ?? null]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      return { file: r.rows[0] };
    });
  });

  app.delete('/:id/files/:file_id', async (req, reply) => {
    app.requireScope(req, 'galleries:write');
    const { userId } = req.auth!;
    const { id, file_id } = req.params as any;
    await withUser(userId, async (db) => {
      await db.query(`DELETE FROM gallery_files WHERE gallery_id=$1 AND file_id=$2`, [id, file_id]);
      await audit(db, { event_type: 'gallery.file_removed', actor_user_id: userId });
    });
    return reply.status(204).send();
  });
}
