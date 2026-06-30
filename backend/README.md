# Backend — Fastify API + workers

TypeScript + Fastify + raw `pg` (RLS-bound) + BullMQ. Implements the full API in
`dev/PRODUCT_SPEC.md` against `infra/schema.sql`.

## Run

```bash
docker compose up -d            # from repo root: Postgres, Redis, MinIO
cp .env.example .env
npm install
npm run db:migrate              # schema + seed + app_functions + partitions + JWT keys
npm run dev                     # API → http://localhost:3000
npm run dev:workers             # workers (separate terminal)
```

Demo admin: `admin@example.com` / `AdminPass!2026`.

## How auth + RLS fit together

- The API connects as the `app_rw` role and is **fully subject to RLS**. Every
  request runs inside a transaction that does `SELECT set_config('app.current_user_id', <uuid>, true)`
  (`src/db.ts → withUser`). PostgreSQL RLS then scopes all reads/writes to that user.
- Admin endpoints use the `app_admin` role (also RLS-bound) via `withUser(..., { admin: true })`
  and `admin_*` SECURITY DEFINER helpers that call `require_admin()`.
- Pre-auth and public flows (register, login, refresh, API-key resolution, public
  share/gallery, Stripe webhook) cannot have a user context yet, so they call the
  SECURITY DEFINER helpers in `infra/app_functions.sql` (which enforce their own rules).
- Background workers connect with a BYPASSRLS role (`DATABASE_WORKER_URL`) because
  they operate across tenants (scan, blob-sweep, purge, checkpoints).

## Layout

```
src/
  server.ts            Fastify bootstrap, error mapping, route registration
  config.ts            env config
  db.ts                pg pools + withUser (RLS GUC) + sysQuery
  http.ts              auth context, validation, ip helpers
  plugins/auth.ts      JWT + API-key authentication, scope/admin guards
  lib/                 crypto, s3, redis, email, jwt, audit, stripe, errors
  queues.ts            BullMQ producers
  routes/              auth, user, storage, files, folders, tags, sharing,
                       galleries, pools, apikeys, webhooks, audit, admin,
                       public, stripe
  workers/index.ts     thumbnail, scan, webhook-deliver, export-gen +
                       cron: transform-evict, blob-sweep, purge-*, audit-checkpoint,
                       partition-maintenance
scripts/migrate.ts     local bootstrap runner
```

## Notes

- **Quota** is never summed from files — it is the atomic `quota_counters` ledger,
  charged by the `enforce_file_quota` trigger. A `P0001 quota_exceeded` maps to HTTP 422.
- **Dedup** is content-addressed in `storage_blobs`; a hash hit skips the S3 upload.
- **Stripe** is optional — without `STRIPE_SECRET_KEY`, `/storage/purchase` returns a
  mock checkout the frontend completes via `/storage/purchase/mock-complete` (dev only).
- **Scan** worker is a ClamAV stub that flags the standard EICAR test string.
