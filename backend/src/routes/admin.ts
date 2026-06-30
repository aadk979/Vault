import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { withUser } from '../db.js';
import { parse } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { sha256hex } from '../lib/crypto.js';
import { getObjectBuffer } from '../lib/s3.js';

/** Admin routes run on the app_admin pool (RLS-bound with admin policies). */
const adminDb = <T>(userId: string, fn: any) => withUser(userId, fn, { admin: true }) as Promise<T>;

export default async function adminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', async (req) => app.requireAdmin(req));

  // ---- App config (render limit) -------------------------------------------
  app.get('/config', async (req) => {
    const { userId } = req.auth!;
    return adminDb(userId, async (db: any) => {
      const r = await db.query(`SELECT int_value FROM app_config WHERE key = 'max_render_bytes'`);
      return { max_render_bytes: Number(r.rows[0]?.int_value ?? 0) };
    });
  });

  app.patch('/config', async (req) => {
    const { userId } = req.auth!;
    // Cap at 2 GiB: the browser must download the whole object to preview it.
    const body = parse(
      z.object({ max_render_bytes: z.number().int().min(0).max(2147483648) }),
      req.body ?? {}
    );
    return adminDb(userId, async (db: any) => {
      await db.query(`SELECT admin_update_config_int('max_render_bytes', $1)`, [body.max_render_bytes]);
      return { max_render_bytes: body.max_render_bytes };
    });
  });

  app.get('/users', async (req) => {
    const { userId } = req.auth!;
    const q = parse(
      z.object({
        search: z.string().optional(),
        status: z.enum(['active', 'suspended', 'soft_deleted']).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        cursor_at: z.string().datetime().optional(),
        cursor_id: z.string().uuid().optional(),
      }),
      req.query
    );
    return adminDb(userId, async (db: any) => {
      const r = await db.query(`SELECT * FROM admin_list_users($1,$2,$3,$4,$5)`, [
        q.search ?? null,
        q.status ?? null,
        q.limit,
        q.cursor_at ?? null,
        q.cursor_id ?? null,
      ]);
      const last = r.rows[r.rows.length - 1];
      return { users: r.rows, next_cursor: last ? { cursor_at: last.created_at, cursor_id: last.id } : null };
    });
  });

  app.get('/users/:id/storage', async (req) => {
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return adminDb(userId, async (db: any) => {
      const r = await db.query(`SELECT * FROM admin_user_storage($1)`, [id]);
      return r.rows[0] ?? { quota_bytes: 0, used_bytes: 0, available_bytes: 0, pct_used: 0 };
    });
  });

  app.post('/users/:id/suspend', async (req) => {
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    const body = parse(z.object({ reason: z.string().max(280).optional() }), req.body ?? {});
    if (id === userId) throw new ApiError('CONFLICT', 'Cannot suspend yourself');
    await adminDb(userId, (db: any) => db.query(`SELECT admin_suspend_user($1,$2)`, [id, body.reason ?? null]));
    return { suspended: true };
  });

  app.post('/users/:id/unsuspend', async (req) => {
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await adminDb(userId, (db: any) => db.query(`SELECT admin_unsuspend_user($1)`, [id]));
    return { unsuspended: true };
  });

  app.post('/users/:id/promote', async (req) => {
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    if (id === userId) throw new ApiError('SELF_ROLE_CHANGE');
    await adminDb(userId, (db: any) => db.query(`SELECT admin_set_role($1,'admin')`, [id]));
    return { role: 'admin' };
  });

  app.post('/users/:id/demote', async (req) => {
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    if (id === userId) throw new ApiError('SELF_ROLE_CHANGE');
    return adminDb(userId, async (db: any) => {
      // App-level last-admin guard (the DB does not enforce it in v4).
      const count = (await db.query(`SELECT admin_count_active_admins() AS n`)).rows[0].n;
      const target = (await db.query(`SELECT role FROM users WHERE id=$1`, [id])).rows[0];
      if (target?.role === 'admin' && count <= 1) throw new ApiError('CONFLICT', 'Cannot demote the last admin');
      await db.query(`SELECT admin_set_role($1,'user')`, [id]);
      return { role: 'user' };
    });
  });

  app.post('/users/:id/soft-delete', async (req) => {
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    await adminDb(userId, (db: any) => db.query(`SELECT admin_soft_delete_user($1)`, [id]));
    return { soft_deleted: true };
  });

  app.get('/users/:id/files', async (req) => {
    const { userId } = req.auth!;
    const id = (req.params as any).id;
    return adminDb(userId, async (db: any) => {
      const r = await db.query(`SELECT * FROM admin_list_user_files($1, 200)`, [id]);
      return { files: r.rows };
    });
  });

  app.delete('/users/:id/files/:file_id', async (req, reply) => {
    const { userId } = req.auth!;
    const { id, file_id } = req.params as any;
    await adminDb(userId, (db: any) => db.query(`SELECT admin_soft_delete_file($1,$2)`, [id, file_id]));
    return reply.status(204).send();
  });

  app.get('/audit', async (req) => {
    const { userId } = req.auth!;
    const q = parse(
      z.object({
        user_id: z.string().uuid().optional(),
        before: z.string().datetime().optional(),
        cursor_id: z.coerce.number().int().optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      }),
      req.query
    );
    return adminDb(userId, async (db: any) => {
      const params: any[] = [q.limit];
      const where: string[] = [];
      let p = 1;
      if (q.user_id) { params.push(q.user_id); where.push(`(actor_user_id=$${++p} OR subject_user_id=$${p})`); }
      if (q.before && q.cursor_id !== undefined) { params.push(q.before, q.cursor_id); where.push(`(created_at, id) < ($${p + 1}, $${p + 2})`); p += 2; }
      const r = await db.query(
        `SELECT id, event_type, actor_type, actor_user_id, subject_user_id, file_id, file_name,
                payment_id, pool_id, detail, created_at
         FROM audit_log ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY created_at DESC, id DESC LIMIT $1`,
        params
      );
      const last = r.rows[r.rows.length - 1];
      return { events: r.rows, next_cursor: last ? { before: last.created_at, cursor_id: last.id } : null };
    });
  });

  app.get('/audit/checkpoints', async (req) => {
    const { userId } = req.auth!;
    return adminDb(userId, async (db: any) => {
      const r = await db.query(
        `SELECT id, from_audit_id, to_audit_id, row_count, encode(batch_sha256,'hex') AS batch_sha256,
                external_ref, signed_at
         FROM external_audit_checkpoints ORDER BY id DESC LIMIT 100`
      );
      return { checkpoints: r.rows };
    });
  });

  // Re-hash audit batches and compare with stored checkpoints (PRODUCT_SPEC §9.5).
  app.post('/audit/verify', async (req) => {
    const { userId } = req.auth!;
    return adminDb(userId, async (db: any) => {
      const cps = (
        await db.query(
          `SELECT id, from_audit_id, to_audit_id, encode(batch_sha256,'hex') AS batch_sha256
           FROM external_audit_checkpoints ORDER BY id`
        )
      ).rows;
      const results = [];
      for (const cp of cps) {
        const batch = await db.query(
          `SELECT id, event_type, actor_type, actor_user_id, subject_user_id, file_id, file_name,
                  file_size_bytes, payment_id, pool_id, detail, created_at
           FROM audit_log WHERE id >= $1 AND id <= $2 ORDER BY id`,
          [cp.from_audit_id, cp.to_audit_id]
        );
        const canonical = JSON.stringify(batch.rows);
        const ok = sha256hex(canonical) === cp.batch_sha256;
        results.push({ checkpoint_id: cp.id, range: [cp.from_audit_id, cp.to_audit_id], ok });
      }
      return { verified: results.every((r) => r.ok), results };
    });
  });
}
