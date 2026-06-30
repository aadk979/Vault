import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withUser } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { audit } from '../lib/audit.js';

const HEX = z.string().regex(/^#[0-9A-Fa-f]{6}$/);

export default async function tagsRoutes(app: FastifyInstance) {
  app.get('/tags', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT t.id, t.name, t.color, t.created_at,
                (SELECT count(*)::int FROM file_tags ft WHERE ft.tag_id=t.id) AS file_count
         FROM tags t WHERE t.user_id=$1 ORDER BY t.name`,
        [userId]
      );
      return { tags: r.rows };
    });
  });

  app.post('/tags', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const body = parse(z.object({ name: z.string().min(1).max(64), color: HEX.optional() }), req.body);
    const tag = await withUser(userId, async (db) => {
      const r = await db.query(
        `INSERT INTO tags (user_id, name, color) VALUES ($1,$2,$3) RETURNING id, name, color, created_at`,
        [userId, body.name, body.color ?? null]
      );
      await audit(db, { event_type: 'tag.created', actor_user_id: userId, detail: { name: body.name } });
      return r.rows[0];
    });
    return reply.status(201).send({ tag });
  });

  app.patch('/tags/:id', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(z.object({ name: z.string().min(1).max(64).optional(), color: HEX.nullable().optional() }), req.body);
    return withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE tags SET name=COALESCE($2,name),
                         color=CASE WHEN $4 THEN $3 ELSE color END
         WHERE id=$1 AND user_id=$5 RETURNING id, name, color`,
        [id, body.name ?? null, body.color ?? null, body.color !== undefined, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      return { tag: r.rows[0] };
    });
  });

  app.delete('/tags/:id', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const r = await db.query(`DELETE FROM tags WHERE id=$1 AND user_id=$2 RETURNING id`, [id, userId]);
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      await audit(db, { event_type: 'tag.deleted', actor_user_id: userId });
    });
    return reply.status(204).send();
  });

  // Apply tag(s) to a file.
  app.post('/files/:id/tags', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const fileId = (req.params as any).id;
    const body = parse(z.object({ tag_ids: z.array(z.string().uuid()).min(1) }), req.body);
    return withUser(userId, async (db) => {
      for (const tagId of body.tag_ids) {
        await db.query(
          `INSERT INTO file_tags (file_id, tag_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
          [fileId, tagId]
        );
      }
      const r = await db.query(
        `SELECT t.id, t.name, t.color FROM file_tags ft JOIN tags t ON t.id=ft.tag_id WHERE ft.file_id=$1`,
        [fileId]
      );
      return { tags: r.rows };
    });
  });

  app.delete('/files/:id/tags/:tag_id', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const { id, tag_id } = req.params as any;
    await withUser(userId, async (db) => {
      await db.query(`DELETE FROM file_tags WHERE file_id=$1 AND tag_id=$2`, [id, tag_id]);
    });
    return reply.status(204).send();
  });
}
