import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withUser, sysQuery } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { sendEmail } from '../lib/email.js';

export default async function poolsRoutes(app: FastifyInstance) {
  app.get('/', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT p.id, p.name, p.owner_id, p.created_at,
                pm.member_role, pm.accepted_at,
                (p.owner_id = $1) AS is_owner
         FROM pool_members pm JOIN storage_pools p ON p.id = pm.pool_id
         WHERE pm.user_id = $1 ORDER BY p.created_at DESC`,
        [userId]
      );
      return { pools: r.rows };
    });
  });

  app.post('/', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const body = parse(z.object({ name: z.string().min(1).max(120) }), req.body);
    const pool = await withUser(userId, async (db) => {
      const p = (await db.query(`INSERT INTO storage_pools (owner_id, name) VALUES ($1,$2) RETURNING id, name, created_at`, [userId, body.name])).rows[0];
      await db.query(`INSERT INTO pool_members (pool_id, user_id, member_role, accepted_at) VALUES ($1,$2,'owner', now())`, [p.id, userId]);
      await audit(db, { event_type: 'pool.created', actor_user_id: userId, pool_id: p.id });
      return p;
    });
    return reply.status(201).send({ pool });
  });

  app.patch('/:id', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(z.object({ name: z.string().min(1).max(120) }), req.body);
    return withUser(userId, async (db) => {
      const r = await db.query(`UPDATE storage_pools SET name=$2 WHERE id=$1 AND owner_id=$3 RETURNING id, name`, [id, body.name, userId]);
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      return { pool: r.rows[0] };
    });
  });

  app.delete('/:id', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const r = await db.query(`DELETE FROM storage_pools WHERE id=$1 AND owner_id=$2 RETURNING id`, [id, userId]);
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND', 'Pool not found or not owner');
      await audit(db, { event_type: 'pool.deleted', actor_user_id: userId, pool_id: id });
    });
    return reply.status(204).send();
  });

  app.get('/:id/storage', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT COALESCE(SUM(quota_bytes),0) AS quota_bytes, COALESCE(SUM(used_bytes),0) AS used_bytes
         FROM quota_counters WHERE pool_id=$1`,
        [id]
      );
      const row = r.rows[0];
      return { quota_bytes: Number(row.quota_bytes), used_bytes: Number(row.used_bytes), available_bytes: Number(row.quota_bytes) - Number(row.used_bytes) };
    });
  });

  app.get('/:id/members', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT pm.user_id, pm.member_role, pm.quota_cap_bytes, pm.invited_at, pm.accepted_at, u.display_name
         FROM pool_members pm JOIN users u ON u.id=pm.user_id WHERE pm.pool_id=$1 ORDER BY pm.invited_at`,
        [id]
      );
      return { members: r.rows };
    });
  });

  app.post('/:id/members', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(z.object({ email: z.string().email(), quota_cap_bytes: z.number().int().min(1).optional() }), req.body);
    const recipient = (await sysQuery(`SELECT find_active_user_by_email($1) AS id`, [body.email])).rows[0].id;
    if (!recipient) throw new ApiError('NOT_FOUND', 'No active user with that email');
    await withUser(userId, async (db) => {
      const owns = await db.query(`SELECT 1 FROM storage_pools WHERE id=$1 AND owner_id=$2`, [id, userId]);
      if (owns.rows.length === 0) throw new ApiError('FORBIDDEN', 'Only the owner can invite');
      try {
        await db.query(
          `INSERT INTO pool_members (pool_id, user_id, member_role, quota_cap_bytes) VALUES ($1,$2,'member',$3)`,
          [id, recipient, body.quota_cap_bytes ?? null]
        );
      } catch (e: any) {
        if (e?.code === '23505') throw new ApiError('CONFLICT', 'Already a member');
        throw e;
      }
      await audit(db, { event_type: 'pool.member_invited', actor_user_id: userId, pool_id: id, subject_user_id: recipient });
    });
    await sendEmail(body.email, 'Storage pool invite', 'You have been invited to a shared storage pool. Open the app to accept.');
    return reply.status(201).send({ ok: true });
  });

  app.post('/:id/members/accept', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE pool_members SET accepted_at=now() WHERE pool_id=$1 AND user_id=$2 AND accepted_at IS NULL RETURNING pool_id`,
        [id, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND', 'No pending invite');
      await audit(db, { event_type: 'pool.member_accepted', actor_user_id: userId, pool_id: id });
      return { accepted: true };
    });
  });

  app.delete('/:id/members/:user_id', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const { id, user_id } = req.params as any;
    await withUser(userId, async (db) => {
      const owns = await db.query(`SELECT 1 FROM storage_pools WHERE id=$1 AND owner_id=$2`, [id, userId]);
      if (owns.rows.length === 0 && user_id !== userId) throw new ApiError('FORBIDDEN');
      await db.query(`DELETE FROM pool_members WHERE pool_id=$1 AND user_id=$2 AND member_role<>'owner'`, [id, user_id]);
      await audit(db, { event_type: 'pool.member_removed', actor_user_id: userId, pool_id: id, subject_user_id: user_id });
    });
    return reply.status(204).send();
  });

  app.post('/:id/grants', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(z.object({ grant_id: z.string().uuid() }), req.body);
    try {
      const r = await sysQuery(`SELECT allocate_grant_to_pool($1,$2,$3) AS new_grant`, [userId, body.grant_id, id]);
      return { new_grant_id: r.rows[0].new_grant };
    } catch (e: any) {
      if (String(e.message).includes('not pool owner')) throw new ApiError('FORBIDDEN');
      if (String(e.message).includes('not found')) throw new ApiError('NOT_FOUND', 'Grant not found');
      throw e;
    }
  });
}
