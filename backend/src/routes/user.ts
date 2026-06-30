import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withUser, sysQuery } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { config } from '../config.js';
import { randomToken, sha256hex } from '../lib/crypto.js';
import { authenticator } from 'otplib';
import { decryptSecret } from '../lib/crypto.js';
import { redis } from '../lib/redis.js';
import { sendEmail, link } from '../lib/email.js';
import { presignGet } from '../lib/s3.js';
import { queues } from '../queues.js';

export default async function userRoutes(app: FastifyInstance) {
  // Profile + storage summary.
  app.get('/me', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const u = (
        await db.query(
          `SELECT id, email, email_verified, display_name, avatar_key, role, status,
                  referral_code, created_at
           FROM users WHERE id = $1`,
          [userId]
        )
      ).rows[0];
      const q = (
        await db.query(
          `SELECT quota_bytes, used_bytes, quota_bytes - used_bytes AS available_bytes
           FROM quota_counters WHERE user_id = $1 AND pool_id IS NULL`,
          [userId]
        )
      ).rows[0];
      return { user: u, storage: q };
    });
  });

  app.patch('/me', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const body = parse(
      z.object({ display_name: z.string().min(1).max(120).optional(), avatar_key: z.string().optional() }),
      req.body
    );
    return withUser(userId, async (db) => {
      const r = await db.query(
        `UPDATE users SET display_name = COALESCE($2, display_name),
                          avatar_key   = COALESCE($3, avatar_key)
         WHERE id = $1 RETURNING id, email, display_name, avatar_key`,
        [userId, body.display_name ?? null, body.avatar_key ?? null]
      );
      return { user: r.rows[0] };
    });
  });

  // Soft-delete account (MFA step-up; cascade via soft_delete_user()).
  app.delete('/me', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const body = parse(z.object({ totp_code: z.string().optional() }), req.body ?? {});

    // MFA step-up if enrolled.
    const mfa = (await sysQuery(`SELECT * FROM auth_user_mfa($1)`, [userId])).rows;
    if (mfa.length > 0) {
      const totp = mfa.find((m: any) => m.method_type === 'totp');
      const ok = totp && body.totp_code && authenticator.check(body.totp_code, decryptSecret(totp.credential));
      if (!ok) throw new ApiError('MFA_REQUIRED', 'MFA verification required to delete your account');
    }

    // Email a recovery token before the email gets pseudonymised.
    const email = (await withUser(userId, (db) => db.query(`SELECT email FROM users WHERE id=$1`, [userId]))).rows[0]
      ?.email;
    const recovery = randomToken(32);
    await redis.set(`recovery:${userId}`, sha256hex(recovery), 'EX', config.features.purgeRetentionDays * 86400);
    if (email) {
      await sendEmail(
        email,
        'Account deletion — recovery link',
        `Your account is scheduled for deletion. To reactivate within ${config.features.purgeRetentionDays} days, use this recovery token with a new email: <code>${recovery}</code> (user id ${userId}). <a href="${link(
          `/reactivate?user_id=${userId}&recovery_token=${recovery}`
        )}">Reactivate</a>`
      );
    }

    await sysQuery(`SELECT soft_delete_user($1)`, [userId]);
    await sysQuery(
      `UPDATE users SET purge_scheduled_at = now() + ($2||' days')::interval WHERE id = $1`,
      [userId, String(config.features.purgeRetentionDays)]
    );
    return reply.status(204).send();
  });

  // PDPA data export.
  app.post('/export', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = await withUser(userId, async (db) => {
      const r = await db.query(
        `INSERT INTO data_export_requests (user_id, status) VALUES ($1,'pending') RETURNING id`,
        [userId]
      );
      return r.rows[0].id;
    });
    await queues.exportGen.add('generate', { exportId: id, userId });
    return reply.status(202).send({ export_id: id, status: 'pending' });
  });

  app.get('/export/:id', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT id, status, requested_at, completed_at, expires_at, export_s3_key
         FROM data_export_requests WHERE id = $1 AND user_id = $2`,
        [id, userId]
      );
      if (r.rows.length === 0) throw new ApiError('NOT_FOUND');
      const row = r.rows[0];
      let download_url: string | null = null;
      if (row.status === 'ready' && row.export_s3_key && (!row.expires_at || new Date(row.expires_at) > new Date())) {
        download_url = await presignGet(row.export_s3_key, 300, 'export.zip');
      }
      return { export: { ...row, export_s3_key: undefined }, download_url };
    });
  });
}
