# Digital Storage Platform

A pay-once, own-forever personal cloud storage service. Monorepo containing:

| Package | Description |
|---|---|
| `backend/` | Fastify + TypeScript API and BullMQ workers. Connects to PostgreSQL (RLS-bound), Redis, and S3-compatible object storage. Implements the full feature set in `dev/PRODUCT_SPEC.md`. |
| `frontend/` | Next.js **static export** (no SSR server — produces self-hostable HTML/JS). Cal.com-styled UI per `dev/design.md`. Talks to the backend over REST via `NEXT_PUBLIC_API_URL`. |
| `sdk/` | `@platform/storage-sdk` — typed TypeScript client used by developers and the frontend. |
| `infra/` | `schema.sql` (copied from `dev/`), seed data, and DB bootstrap. |

The frontend and backend are **independently hostable**. The frontend is a pure client bundle; drop the contents of `frontend/out/` on any static host (S3, Cloudflare Pages, nginx) and point it at a backend with `NEXT_PUBLIC_API_URL`.

## Quick start (local, full stack)

```bash
# 1. Bring up Postgres + Redis + MinIO (S3) and apply the schema
docker compose up -d

# 2. Backend API + workers
cd backend
cp .env.example .env          # edit secrets as needed
npm install
npm run db:migrate            # applies infra/schema.sql + seed
npm run dev                   # API on http://localhost:3000
npm run dev:workers           # background workers (separate terminal)

# 3. Frontend (static dev server, then static export)
cd ../frontend
cp .env.example .env.local    # NEXT_PUBLIC_API_URL=http://localhost:3000
npm install
npm run dev                   # http://localhost:3001 (dev)
npm run build                 # static export -> frontend/out/
```

## Architecture

```
Browser / SDK ──HTTPS──► Fastify API (app_rw, RLS-bound)
                              │
              ┌───────────────┼────────────────┐
        PostgreSQL 14+      Redis            S3 / MinIO
         (RLS, 4 roles)   (rate limit,      (content-addressed
                            BullMQ queues)    blobs + CDN)
                              │
                         BullMQ workers
              (thumbnail, scan, webhook, export,
               blob-sweep, purge, audit-checkpoint)
```

Security model, quota model, dedup, and append-only ledgers are documented in
`dev/PRODUCT_SPEC.md` §13–15 and enforced by `infra/schema.sql`.

See `backend/README.md` and `frontend/README.md` for package-level detail.


370-Epsq mcNuMsL6 R5E0kmSA D4J6p2LW rrEeP2Ix PxqLFHr3 VQEY46Li JvNPmznP JFGYeuz0 zGQmi6rf
