import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withUser } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { audit } from '../lib/audit.js';

export default async function foldersRoutes(app: FastifyInstance) {
  app.get('/', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT id, name, parent_id, path, created_at
         FROM folders WHERE user_id=$1 AND parent_id IS NULL AND deleted_at IS NULL
         ORDER BY name`,
        [userId]
      );
      return { folders: r.rows };
    });
  });

  app.get('/:id', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const f = (await db.query(`SELECT * FROM folders WHERE id=$1 AND deleted_at IS NULL`, [id])).rows[0];
      if (!f) throw new ApiError('NOT_FOUND');
      const children = await db.query(
        `SELECT id, name, parent_id, path, created_at FROM folders
         WHERE parent_id=$1 AND deleted_at IS NULL ORDER BY name`,
        [id]
      );
      return { folder: f, children: children.rows };
    });
  });

  app.get('/:id/files', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT f.id, f.original_filename, f.mime_type,
                is_renderable(f.mime_type, b.size_bytes, f.client_encrypted) AS is_renderable,
                f.scan_status, f.created_at, b.size_bytes
         FROM files f JOIN storage_blobs b ON b.id=f.blob_id
         WHERE f.folder_id=$1 AND f.user_id=$2 AND f.status='active'
         ORDER BY f.created_at DESC`,
        [id, userId]
      );
      return { files: r.rows };
    });
  });

  app.post('/', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const body = parse(
      z.object({ name: z.string().min(1).max(255), parent_id: z.string().uuid().optional(), pool_id: z.string().uuid().optional() }),
      req.body
    );
    const folder = await withUser(userId, async (db) => {
      const r = await db.query(
        `INSERT INTO folders (user_id, parent_id, pool_id, name, path)
         VALUES ($1,$2,$3,$4,'/') RETURNING id, name, parent_id, path, created_at`,
        [userId, body.parent_id ?? null, body.pool_id ?? null, body.name]
      );
      await audit(db, { event_type: 'folder.created', actor_user_id: userId, detail: { name: body.name } });
      return r.rows[0];
    });
    return reply.status(201).send({ folder });
  });

  app.patch('/:id', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(
      z.object({ name: z.string().min(1).max(255).optional(), parent_id: z.string().uuid().nullable().optional() }),
      req.body
    );
    return withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE folders SET name = COALESCE($2,name),
                            parent_id = CASE WHEN $4 THEN $3 ELSE parent_id END
         WHERE id=$1 AND user_id=$5 AND deleted_at IS NULL
         RETURNING id, name, parent_id, path`,
        [id, body.name ?? null, body.parent_id ?? null, body.parent_id !== undefined, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      await audit(db, { event_type: body.parent_id !== undefined ? 'folder.moved' : 'folder.renamed', actor_user_id: userId });
      return { folder: r.rows[0] };
    });
  });

  app.delete('/:id', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      // Detach files (they become root-level), then soft-delete the folder.
      await db.query(`UPDATE files SET folder_id=NULL WHERE folder_id=$1 AND user_id=$2`, [id, userId]);
      const r = await db.query(
        `UPDATE folders SET deleted_at=now() WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL RETURNING id`,
        [id, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      await audit(db, { event_type: 'folder.deleted', actor_user_id: userId });
    });
    return reply.status(204).send();
  });
}
