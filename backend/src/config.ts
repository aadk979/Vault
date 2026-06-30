import { readFileSync, existsSync } from 'node:fs';
import 'dotenv/config';

function req(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing required env var: ${name}`);
  return v;
}
function int(name: string, fallback: number): number {
  const v = process.env[name];
  return v ? parseInt(v, 10) : fallback;
}
function readKey(path: string): string {
  if (!existsSync(path)) {
    // Tolerate missing keys at import time so non-JWT scripts can run.
    return '';
  }
  return readFileSync(path, 'utf8');
}

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  port: int('PORT', 3000),
  apiBaseUrl: req('API_BASE_URL', 'http://localhost:3000'),
  appPublicUrl: req('APP_PUBLIC_URL', 'http://localhost:3001'),
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:3001').split(','),

  databaseUrl: req('DATABASE_URL'),
  databaseAdminUrl: req('DATABASE_ADMIN_URL'),
  // Background workers operate across tenants (scan, sweep, purge, checkpoints)
  // and therefore connect with a BYPASSRLS role.
  databaseWorkerUrl: process.env.DATABASE_WORKER_URL ?? process.env.DATABASE_MIGRATE_URL ?? req('DATABASE_ADMIN_URL'),

  jwt: {
    privateKey: readKey(process.env.JWT_PRIVATE_KEY_PATH ?? './keys/jwt_private.pem'),
    publicKey: readKey(process.env.JWT_PUBLIC_KEY_PATH ?? './keys/jwt_public.pem'),
    accessTtlSec: int('JWT_ACCESS_TTL_SEC', 900),
    refreshTtlSec: int('JWT_REFRESH_TTL_SEC', 2592000),
  },

  s3: {
    bucket: req('S3_BUCKET', 'yourbrand-storage'),
    region: req('S3_REGION', 'ap-southeast-1'),
    accessKeyId: req('S3_ACCESS_KEY_ID', 'minioadmin'),
    secretAccessKey: req('S3_SECRET_ACCESS_KEY', 'minioadmin'),
    endpoint: process.env.S3_ENDPOINT || undefined,
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    cdnBaseUrl: process.env.CDN_BASE_URL || '',
  },

  redisUrl: req('REDIS_URL', 'redis://localhost:6379'),

  // Malware scanning via clamd (ClamAV daemon) over TCP using the INSTREAM
  // protocol. When CLAMAV_HOST is unset, the scanner falls back to an EICAR-only
  // pattern match so local development needs no daemon.
  clamav: {
    host: process.env.CLAMAV_HOST || '',
    port: int('CLAMAV_PORT', 3310),
    timeoutMs: int('CLAMAV_TIMEOUT_MS', 120000),
  },

  stripe: {
    secretKey: process.env.STRIPE_SECRET_KEY || '',
    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
    unitPriceId: process.env.STRIPE_UNIT_PRICE_ID || '',
  },

  email: {
    from: process.env.EMAIL_FROM ?? 'noreply@example.com',
    // SMTP transport (e.g. AWS SES SMTP). When host is unset, emails are logged
    // to the console so local development needs no external account.
    smtp: {
      host: process.env.SMTP_HOST || '',
      port: int('SMTP_PORT', 587),
      // STARTTLS on 587 (secure=false); implicit TLS on 465 (secure=true).
      secure: process.env.SMTP_SECURE === 'true',
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
    },
  },

  security: {
    bcryptRounds: int('BCRYPT_ROUNDS', 12),
    encryptionKey: req('ENCRYPTION_KEY'),
    verifyTokenSecret: req('VERIFY_TOKEN_SECRET', 'dev-verify-secret'),
  },

  features: {
    // NOTE: the render size limit is NOT configured here. It lives in the
    // app_config table (key 'max_render_bytes'), is admin-editable at runtime,
    // and is read live by the DB (is_renderable()) — no env var, no restart.
    unitPriceCents: int('UNIT_PRICE_CENTS', 1100),
    unitSizeBytes: 5368709120,
    freeTierBytes: int('FREE_TIER_BYTES', 1073741824),
    referralBonusBytes: int('REFERRAL_BONUS_BYTES', 5368709120),
    purgeRetentionDays: int('PURGE_RETENTION_DAYS', 30),
    webhookMaxEndpoints: int('WEBHOOK_MAX_ENDPOINTS', 10),
  },
};

export type Config = typeof config;
