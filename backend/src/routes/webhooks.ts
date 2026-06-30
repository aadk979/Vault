import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withUser } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { config } from '../config.js';
import { randomToken, sha256, encryptSecret } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';
import { queues } from '../queues.js';

export default async function webhooksRoutes(app: FastifyInstance) {
  app.get('/', async (req) => {
    app.requireScope(req, 'webhooks:write');
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT e.id, e.url, e.environment, e.enabled, e.created_at,
                COALESCE(array_agg(s.event_type) FILTER (WHERE s.event_type IS NOT NULL), '{}') AS events
         FROM webhook_endpoints e LEFT JOIN webhook_subscriptions s ON s.endpoint_id=e.id
         WHERE e.user_id=$1 GROUP BY e.id ORDER BY e.created_at DESC`,
        [userId]
      );
      return { endpoints: r.rows };
    });
  });

  app.post('/', async (req, reply) => {
    app.requireScope(req, 'webhooks:write');
    const { userId } = req.auth!;
    const body = parse(
      z.object({ url: z.string().url(), environment: z.enum(['live', 'test']).default('live'), events: z.array(z.string()).min(1) }),
      req.body
    );
    const raw = randomToken(32);
    const endpoint = await withUser(userId, async (db) => {
      const count = (await db.query(`SELECT count(*)::int AS n FROM webhook_endpoints WHERE user_id=$1`, [userId])).rows[0].n;
      if (count >= config.features.webhookMaxEndpoints) throw new ApiError('CONFLICT', 'Webhook endpoint limit reached');

      const e = (
        await db.query(
          `INSERT INTO webhook_endpoints (user_id, url, environment, encrypted_secret, secret_sha256)
           VALUES ($1,$2,$3,$4,$5) RETURNING id`,
          [userId, body.url, body.environment, encryptSecret(raw), sha256(raw)]
        )
      ).rows[0];
      for (const ev of body.events) {
        try {
          await db.query(`INSERT INTO webhook_subscriptions (endpoint_id, event_type) VALUES ($1,$2)`, [e.id, ev]);
        } catch (err: any) {
          if (err?.code === '22P02') throw new ApiError('VALIDATION_ERROR', `Unknown event type: ${ev}`);
          throw err;
        }
      }
      await audit(db, { event_type: 'webhook.created', actor_user_id: userId });
      return e;
    });
    return reply.status(201).send({ id: endpoint.id, secret: raw, url: body.url, events: body.events });
  });

  app.patch('/:id', async (req) => {
    app.requireScope(req, 'webhooks:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(z.object({ enabled: z.boolean().optional(), events: z.array(z.string()).optional(), url: z.string().url().optional() }), req.body);
    return withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE webhook_endpoints SET enabled=COALESCE($2,enabled), url=COALESCE($3,url)
         WHERE id=$1 AND user_id=$4 RETURNING id, url, enabled`,
        [id, body.enabled ?? null, body.url ?? null, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      if (body.events) {
        await db.query(`DELETE FROM webhook_subscriptions WHERE endpoint_id=$1`, [id]);
        for (const ev of body.events) {
          try {
            await db.query(`INSERT INTO webhook_subscriptions (endpoint_id, event_type) VALUES ($1,$2)`, [id, ev]);
          } catch (err: any) {
            if (err?.code === '22P02') throw new ApiError('VALIDATION_ERROR', `Unknown event type: ${ev}`);
            throw err;
          }
        }
      }
      return { endpoint: r.rows[0] };
    });
  });

  app.delete('/:id', async (req, reply) => {
    app.requireScope(req, 'webhooks:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const r = await db.query(`DELETE FROM webhook_endpoints WHERE id=$1 AND user_id=$2 RETURNING id`, [id, userId]);
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      await audit(db, { event_type: 'webhook.deleted', actor_user_id: userId });
    });
    return reply.status(204).send();
  });

  app.get('/:id/deliveries', async (req) => {
    app.requireScope(req, 'webhooks:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      // RLS webhook_deliveries_self scopes to the caller's endpoints.
      const r = await db.query(
        `SELECT id, event_type, attempt_count, response_status, delivered_at, next_retry_at, created_at
         FROM webhook_deliveries WHERE endpoint_id=$1 ORDER BY created_at DESC LIMIT 100`,
        [id]
      );
      return { deliveries: r.rows };
    });
  });

  app.post('/:id/test', async (req) => {
    app.requireScope(req, 'webhooks:write');
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await withUser(userId, async (db) => {
      const e = await db.query(`SELECT 1 FROM webhook_endpoints WHERE id=$1 AND user_id=$2`, [id, userId]);
      if (e.rows.length === 0) throw new ApiError('NOT_FOUND');
    });
    await queues.webhookDeliver.add('ping', { endpointId: id, ping: true });
    return { sent: true };
  });
}
