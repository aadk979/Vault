import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withUser } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { randomToken, sha256 } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';

const SCOPES = [
  'files:read', 'files:write', 'files:delete', 'files:download',
  'shares:read', 'shares:write', 'galleries:read', 'galleries:write',
  'webhooks:write', 'storage:read',
] as const;

export default async function apiKeysRoutes(app: FastifyInstance) {
  app.get('/', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT k.id, k.label, k.environment, k.key_prefix, k.rate_limit_rpm,
                k.last_used_at, k.expires_at, k.revoked_at, k.created_at,
                COALESCE(array_agg(s.scope) FILTER (WHERE s.scope IS NOT NULL), '{}') AS scopes
         FROM api_keys k LEFT JOIN api_key_scopes s ON s.api_key_id=k.id
         WHERE k.user_id=$1 GROUP BY k.id ORDER BY k.created_at DESC`,
        [userId]
      );
      return { keys: r.rows };
    });
  });

  app.post('/', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const body = parse(
      z.object({
        label: z.string().min(1).max(80),
        environment: z.enum(['live', 'test']).default('live'),
        scopes: z.array(z.enum(SCOPES)).min(1),
        rate_limit_rpm: z.number().int().min(1).max(100000).optional(),
        allowed_ips: z.array(z.string()).optional(),
        expires_at: z.string().datetime().optional(),
      }),
      req.body
    );
    const raw = `sk_${body.environment}_${randomToken(24)}`;
    const prefix = raw.slice(0, 16);

    const key = await withUser(userId, async (db) => {
      const k = (
        await db.query(
          `INSERT INTO api_keys (user_id, environment, label, key_prefix, key_sha256, rate_limit_rpm, expires_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
          [userId, body.environment, body.label, prefix, sha256(raw), body.rate_limit_rpm ?? 60, body.expires_at ?? null]
        )
      ).rows[0];
      for (const s of body.scopes) {
        await db.query(`INSERT INTO api_key_scopes (api_key_id, scope) VALUES ($1,$2)`, [k.id, s]);
      }
      for (const ip of body.allowed_ips ?? []) {
        await db.query(`INSERT INTO api_key_allowed_ips (api_key_id, ip_cidr) VALUES ($1,$2)`, [k.id, ip]);
      }
      await audit(db, { event_type: 'api_key.created', actor_user_id: userId, detail: { label: body.label } });
      return k;
    });
    return reply.status(201).send({ id: key.id, key: raw, key_prefix: prefix, scopes: body.scopes });
  });

  app.patch('/:id', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(
      z.object({
        label: z.string().min(1).max(80).optional(),
        rate_limit_rpm: z.number().int().min(1).nullable().optional(),
        allowed_ips: z.array(z.string()).optional(),
      }),
      req.body
    );
    return withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE api_keys SET label=COALESCE($2,label),
                             rate_limit_rpm=CASE WHEN $4 THEN $3 ELSE rate_limit_rpm END
         WHERE id=$1 AND user_id=$5 RETURNING id, label, rate_limit_rpm`,
        [id, body.label ?? null, body.rate_limit_rpm ?? null, body.rate_limit_rpm !== undefined, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      if (body.allowed_ips) {
        await db.query(`DELETE FROM api_key_allowed_ips WHERE api_key_id=$1`, [id]);
        for (const ip of body.allowed_ips) {
          await db.query(`INSERT INTO api_key_allowed_ips (api_key_id, ip_cidr) VALUES ($1,$2)`, [id, ip]);
        }
      }
      return { key: r.rows[0] };
    });
  });

  app.delete('/:id', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE api_keys SET revoked_at=now() WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL RETURNING id`,
        [id, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      await audit(db, { event_type: 'api_key.revoked', actor_user_id: userId });
    });
    return reply.status(204).send();
  });
}
