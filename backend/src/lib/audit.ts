import type { Db } from '../db.js';
import { redis } from './redis.js';

export interface AuditInput {
  event_type: string;
  actor_type?: 'user' | 'admin' | 'api_key' | 'system' | 'stripe_webhook';
  actor_user_id?: string | null;
  actor_api_key_id?: string | null;
  subject_user_id?: string | null;
  file_id?: string | null;
  file_name?: string | null;
  file_size_bytes?: number | null;
  payment_id?: string | null;
  pool_id?: string | null;
  ip?: string | null;
  user_agent?: string | null;
  detail?: Record<string, unknown>;
}

/**
 * Append an audit_log row, then publish to the webhook-dispatch channel so the
 * webhook-deliver worker can resolve subscriptions and fan out (PRODUCT_SPEC §9.1).
 * The row insert is part of the caller's transaction; the notify is best-effort.
 */
export async function audit(db: Db, a: AuditInput): Promise<void> {
  await db.query(
    `INSERT INTO audit_log
       (event_type, actor_type, actor_user_id, actor_api_key_id, subject_user_id,
        file_id, file_name, file_size_bytes, payment_id, pool_id, ip, user_agent, detail)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      a.event_type,
      a.actor_type ?? 'user',
      a.actor_user_id ?? null,
      a.actor_api_key_id ?? null,
      a.subject_user_id ?? a.actor_user_id ?? null,
      a.file_id ?? null,
      a.file_name ?? null,
      a.file_size_bytes ?? null,
      a.payment_id ?? null,
      a.pool_id ?? null,
      a.ip ?? null,
      a.user_agent ?? null,
      JSON.stringify(a.detail ?? {}),
    ]
  );

  // Fire-and-forget webhook dispatch hint.
  redis
    .publish(
      'webhook:dispatch',
      JSON.stringify({
        event_type: a.event_type,
        subject_user_id: a.subject_user_id ?? a.actor_user_id ?? null,
        data: {
          file_id: a.file_id ?? null,
          file_name: a.file_name ?? null,
          payment_id: a.payment_id ?? null,
          detail: a.detail ?? {},
        },
      })
    )
    .catch(() => {});
}
