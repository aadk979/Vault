import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withUser } from '../db.js';
import { parse } from '../http.js';
import { config } from '../config.js';

export default async function auditRoutes(app: FastifyInstance) {
  // User's own audit feed (cursor pagination on (created_at, id)).
  app.get('/audit', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const q = parse(
      z.object({
        before: z.string().datetime().optional(),
        cursor_id: z.coerce.number().int().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      }),
      req.query
    );
    return withUser(userId, async (db) => {
      const params: any[] = [userId, q.limit];
      let cursor = '';
      if (q.before && q.cursor_id !== undefined) {
        params.push(q.before, q.cursor_id);
        cursor = `AND (created_at, id) < ($3, $4)`;
      }
      const r = await db.query(
        `SELECT id, event_type, actor_type, actor_user_id, subject_user_id, file_id, file_name,
                file_size_bytes, payment_id, pool_id, detail, created_at
         FROM audit_log
         WHERE (actor_user_id = $1 OR subject_user_id = $1) ${cursor}
         ORDER BY created_at DESC, id DESC
         LIMIT $2`,
        params
      );
      const last = r.rows[r.rows.length - 1];
      return {
        events: r.rows,
        next_cursor: last ? { before: last.created_at, cursor_id: last.id } : null,
      };
    });
  });

  // Referral stats + code (PRODUCT_SPEC §3.3).
  app.get('/referrals', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const u = (await db.query(`SELECT referral_code FROM users WHERE id=$1`, [userId])).rows[0];
      const events = await db.query(
        `SELECT re.referred_id, re.created_at, u.display_name AS referred_name
         FROM referral_events re LEFT JOIN users u ON u.id=re.referred_id
         WHERE re.referrer_id=$1 ORDER BY re.created_at DESC`,
        [userId]
      );
      return {
        referral_code: u?.referral_code,
        referral_url: `${config.appPublicUrl}/register?ref=${u?.referral_code}`,
        bonus_bytes: config.features.referralBonusBytes,
        referrals: events.rows,
        total_referred: events.rows.length,
      };
    });
  });
}
