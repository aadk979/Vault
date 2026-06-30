import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import bcrypt from 'bcryptjs';
import { authenticator } from 'otplib';
import QRCode from 'qrcode';
import { sysQuery, withUser } from '../db.js';
import { parse, clientIp } from '../http.js';
import { ApiError } from '../lib/errors.js';
import { config } from '../config.js';
import { sha256, sha256hex, randomToken, encryptSecret, decryptSecret } from '../lib/crypto.js';
import {
  signAccessToken,
  signMfaChallenge,
  verifyMfaChallenge,
  newJti,
} from '../lib/jwt.js';
import { redis, rateLimit } from '../lib/redis.js';
import { sendEmail, link } from '../lib/email.js';
import { audit } from '../lib/audit.js';

const PASSWORD = z
  .string()
  .min(12)
  .refine((p) => /[A-Z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p), {
    message: 'Password needs an uppercase letter, a digit and a symbol',
  });

function verifyEmailToken(userId: string): string {
  return `${userId}.${sha256hex(userId + config.security.verifyTokenSecret)}`;
}

async function issueSession(userId: string, role: 'user' | 'admin', ua: string | null, ip: string | null) {
  const raw = randomToken(32);
  const jti = (
    await sysQuery(`SELECT auth_create_refresh_token($1,$2,$3,$4, now() + ($5||' seconds')::interval) AS jti`, [
      userId,
      sha256(raw),
      ua,
      ip,
      String(config.jwt.refreshTtlSec),
    ])
  ).rows[0].jti;
  const access = signAccessToken({ sub: userId, role, jti });
  return { access_token: access, refresh_token: raw, expires_in: config.jwt.accessTtlSec };
}

export default async function authRoutes(app: FastifyInstance) {
  // ---- Registration --------------------------------------------------------
  app.post('/register', async (req, reply) => {
    const body = parse(
      z.object({
        email: z.string().email(),
        password: PASSWORD,
        display_name: z.string().min(1).max(120).optional(),
        referral_code: z.string().optional(),
      }),
      req.body
    );

    const hash = await bcrypt.hash(body.password, config.security.bcryptRounds);
    let row;
    try {
      const r = await sysQuery(`SELECT * FROM auth_register($1,$2,$3,$4)`, [
        body.email,
        hash,
        body.display_name ?? null,
        body.referral_code ?? null,
      ]);
      row = r.rows[0];
    } catch (e: any) {
      if (String(e?.message).includes('EMAIL_TAKEN')) throw new ApiError('EMAIL_TAKEN');
      throw e;
    }

    if (body.referral_code) {
      await sysQuery(`SELECT auth_apply_referral($1,$2)`, [body.referral_code, row.id]);
    }

    const token = verifyEmailToken(row.id);
    await sendEmail(
      body.email,
      'Verify your email',
      `Welcome! <a href="${link(`/verify-email?token=${token}`)}">Verify your email</a>.`
    );

    return reply.status(201).send({ user_id: row.id, email: body.email, requires_verification: true });
  });

  // ---- Login ---------------------------------------------------------------
  app.post('/login', async (req, reply) => {
    const ip = clientIp(req);
    if (!(await rateLimit(`rl:login:${ip}`, 10, 60))) throw new ApiError('RATE_LIMITED');

    const body = parse(
      z.object({
        email: z.string().email(),
        password: z.string(),
        totp_code: z.string().optional(),
        mfa_challenge_token: z.string().optional(),
      }),
      req.body
    );

    const u = (await sysQuery(`SELECT * FROM auth_find_user_by_email($1)`, [body.email])).rows[0];
    if (!u || !u.password_hash) throw new ApiError('INVALID_CREDENTIALS');
    if (u.status === 'suspended') throw new ApiError('ACCOUNT_SUSPENDED');
    if (u.status === 'soft_deleted') throw new ApiError('INVALID_CREDENTIALS');
    if (!(await bcrypt.compare(body.password, u.password_hash))) throw new ApiError('INVALID_CREDENTIALS');

    const mfa = (await sysQuery(`SELECT * FROM auth_user_mfa($1)`, [u.id])).rows;
    if (mfa.length > 0) {
      if (!body.totp_code) {
        return reply.status(202).send({ mfa_required: true, mfa_challenge_token: signMfaChallenge(u.id) });
      }
      if (body.mfa_challenge_token) {
        try {
          if (verifyMfaChallenge(body.mfa_challenge_token) !== u.id) throw new Error();
        } catch {
          throw new ApiError('MFA_INVALID');
        }
      }
      const totp = mfa.find((m: any) => m.method_type === 'totp');
      let ok = false;
      if (totp) {
        const secret = decryptSecret(totp.credential);
        ok = authenticator.check(body.totp_code, secret);
      }
      if (!ok) {
        // Fall back to a backup code.
        ok = (await sysQuery(`SELECT auth_consume_backup_code($1,$2) AS ok`, [u.id, sha256(body.totp_code)]))
          .rows[0].ok;
      }
      if (!ok) throw new ApiError('MFA_INVALID');
    }

    const session = await issueSession(u.id, u.role, req.headers['user-agent'] ?? null, ip);
    return reply.send(session);
  });

  // ---- Refresh -------------------------------------------------------------
  app.post('/refresh', async (req, reply) => {
    const body = parse(z.object({ refresh_token: z.string() }), req.body);
    const ip = clientIp(req);
    const ua = req.headers['user-agent'] ?? null;
    const raw = randomToken(32);
    const r = await sysQuery(
      `SELECT * FROM auth_rotate_refresh_token($1,$2,$3,$4, now() + ($5||' seconds')::interval)`,
      [sha256(body.refresh_token), sha256(raw), ua, ip, String(config.jwt.refreshTtlSec)]
    );
    if (r.rows.length === 0) throw new ApiError('TOKEN_EXPIRED', 'Refresh token invalid or expired');
    const { user_id, role, jti } = r.rows[0];
    return reply.send({
      access_token: signAccessToken({ sub: user_id, role, jti }),
      refresh_token: raw,
      expires_in: config.jwt.accessTtlSec,
    });
  });

  // ---- Logout --------------------------------------------------------------
  app.post('/logout', async (req, reply) => {
    const body = parse(z.object({ refresh_token: z.string() }), req.body);
    await sysQuery(`SELECT auth_revoke_refresh_by_hash($1)`, [sha256(body.refresh_token)]);
    return reply.status(204).send();
  });

  // ---- Verify email --------------------------------------------------------
  app.get('/verify-email', async (req, reply) => {
    const token = (req.query as any)?.token as string | undefined;
    if (!token || !token.includes('.')) throw new ApiError('VALIDATION_ERROR');
    const [userId] = token.split('.');
    if (verifyEmailToken(userId) !== token) throw new ApiError('RECOVERY_TOKEN_INVALID', 'Invalid verification token');
    await sysQuery(`SELECT auth_mark_email_verified($1)`, [userId]);
    return reply.send({ verified: true });
  });

  // ---- Forgot / reset password ---------------------------------------------
  app.post('/forgot-password', async (req, reply) => {
    const body = parse(z.object({ email: z.string().email() }), req.body);
    if (!(await rateLimit(`rl:forgot:${body.email}`, 3, 900))) throw new ApiError('RATE_LIMITED');
    const u = (await sysQuery(`SELECT * FROM auth_find_user_by_email($1)`, [body.email])).rows[0];
    if (u && u.status === 'active') {
      const raw = randomToken(32);
      await redis.set(`reset:${sha256hex(raw)}`, u.id, 'EX', 3600);
      await sendEmail(
        body.email,
        'Reset your password',
        `<a href="${link(`/reset-password?token=${raw}`)}">Reset your password</a> (valid 1 hour).`
      );
    }
    // Always 200 to avoid email enumeration.
    return reply.send({ ok: true });
  });

  app.post('/reset-password', async (req, reply) => {
    const body = parse(z.object({ token: z.string(), password: PASSWORD }), req.body);
    const key = `reset:${sha256hex(body.token)}`;
    const userId = await redis.get(key);
    if (!userId) throw new ApiError('RECOVERY_TOKEN_INVALID', 'Reset token invalid or expired');
    await sysQuery(`SELECT auth_set_password($1,$2)`, [
      userId,
      await bcrypt.hash(body.password, config.security.bcryptRounds),
    ]);
    await redis.del(key);
    return reply.send({ ok: true });
  });

  // ---- Reactivation (changed in v4: requires new email) --------------------
  app.post('/reactivate', async (req, reply) => {
    const body = parse(
      z.object({
        user_id: z.string().uuid(),
        recovery_token: z.string(),
        password: z.string(),
        new_email: z.string().email(),
      }),
      req.body
    );
    if (!(await rateLimit(`rl:reactivate:${clientIp(req)}`, 3, 900))) throw new ApiError('RATE_LIMITED');

    const stored = await redis.get(`recovery:${body.user_id}`);
    if (!stored || stored !== sha256hex(body.recovery_token)) {
      throw new ApiError('RECOVERY_TOKEN_INVALID');
    }
    const u = (await sysQuery(`SELECT * FROM auth_get_for_reactivate($1)`, [body.user_id])).rows[0];
    if (!u || u.status !== 'soft_deleted') throw new ApiError('RECOVERY_TOKEN_INVALID');
    if (u.purge_scheduled_at && new Date(u.purge_scheduled_at) < new Date()) throw new ApiError('ACCOUNT_PURGED');
    if (!u.password_hash || !(await bcrypt.compare(body.password, u.password_hash)))
      throw new ApiError('INVALID_CREDENTIALS');
    if (await sysQuery(`SELECT auth_email_active($1) AS x`, [body.new_email]).then((r) => r.rows[0].x))
      throw new ApiError('EMAIL_TAKEN');

    await sysQuery(`SELECT reactivate_user($1,$2)`, [body.user_id, body.new_email]);
    await sysQuery(`SELECT auth_restore_user_files($1)`, [body.user_id]); // best-effort within retention
    await redis.del(`recovery:${body.user_id}`);

    const session = await issueSession(body.user_id, 'user', req.headers['user-agent'] ?? null, clientIp(req));
    await sendEmail(body.new_email, 'Verify your email', `<a href="${link(`/verify-email?token=${verifyEmailToken(body.user_id)}`)}">Verify your new email</a>.`);
    return reply.send(session);
  });

  // ---- MFA: TOTP -----------------------------------------------------------
  app.post('/mfa/totp/setup', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const secret = authenticator.generateSecret();
    const otpauth = authenticator.keyuri('user', 'StoragePlatform', secret);
    // Stash the pending (encrypted) secret in Redis until verified.
    await redis.set(`mfa:setup:${userId}`, JSON.stringify(encryptSecret(secret)), 'EX', 600);
    const qr = await QRCode.toDataURL(otpauth);
    return { secret, otpauth, qr_data_url: qr };
  });

  app.post('/mfa/totp/verify', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const body = parse(z.object({ code: z.string() }), req.body);
    const pending = await redis.get(`mfa:setup:${userId}`);
    if (!pending) throw new ApiError('VALIDATION_ERROR', 'No pending TOTP setup');
    const enc = JSON.parse(pending);
    if (!authenticator.check(body.code, decryptSecret(enc))) throw new ApiError('MFA_INVALID');

    // Generate 10 backup codes.
    const codes = Array.from({ length: 10 }, () => randomToken(6).slice(0, 10));
    await withUser(userId, async (db) => {
      await db.query(
        `INSERT INTO user_mfa_methods (user_id, method_type, label, credential, verified)
         VALUES ($1,'totp','Authenticator app',$2,true)`,
        [userId, enc]
      );
      for (const c of codes) {
        await db.query(`INSERT INTO mfa_backup_codes (user_id, code_sha256) VALUES ($1,$2)`, [
          userId,
          sha256(c),
        ]);
      }
      await audit(db, { event_type: 'mfa.enabled', actor_user_id: userId });
    });
    await redis.del(`mfa:setup:${userId}`);
    return { enabled: true, backup_codes: codes };
  });

  app.get('/mfa/backup-codes', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT id, (used_at IS NOT NULL) AS used, created_at
         FROM mfa_backup_codes WHERE user_id = $1 ORDER BY created_at`,
        [userId]
      );
      return { codes: r.rows };
    });
  });

  app.post('/mfa/backup-codes/regenerate', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const codes = Array.from({ length: 10 }, () => randomToken(6).slice(0, 10));
    await withUser(userId, async (db) => {
      // Mark existing unused as used so the per-user max-10 trigger stays satisfied.
      await db.query(`UPDATE mfa_backup_codes SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [
        userId,
      ]);
      for (const c of codes) {
        await db.query(`INSERT INTO mfa_backup_codes (user_id, code_sha256) VALUES ($1,$2)`, [userId, sha256(c)]);
      }
    });
    return { backup_codes: codes };
  });

  // ---- Sessions ------------------------------------------------------------
  app.get('/sessions', async (req) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    return withUser(userId, async (db) => {
      const r = await db.query(
        `SELECT jti, user_agent, ip, created_at, expires_at, (revoked_at IS NOT NULL) AS revoked
         FROM refresh_tokens WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId]
      );
      return { sessions: r.rows };
    });
  });

  app.delete('/sessions/:jti', async (req, reply) => {
    app.requireAuth(req);
    const { userId } = req.auth!;
    const jti = (req.params as any).jti;
    await withUser(userId, async (db) => {
      await db.query(`UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND jti = $2`, [userId, jti]);
    });
    return reply.status(204).send();
  });
}
