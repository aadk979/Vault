# Digital Storage Platform — Complete Product Specification

> **Audience:** engineering team / local build agent.
> **Schema:** see `schema_v4.sql`. All data constraints, triggers, RLS policies, and helper functions are enforced there; this document covers business logic, API contracts, and flows that the application layer must implement on top of the schema. Where the schema enforces something, this spec says so explicitly so you don't double-implement or contradict it.

---

## 0. What Changed in Schema v4 (read this first)

v4 is a structural revision of v3 with 41 fixes. The most consequential ones change how the application must be built, so they are summarized here before the feature catalogue. Section references point to where each is detailed.

- **Physical/logical split — `storage_blobs` + `files` + `upload_jobs` (C5, H1).** A `files` row no longer holds `storage_key`. Physical bytes live in `storage_blobs` (content-addressed, with `ref_count`); a `files` row references one blob via `blob_id`. Multiple files can point to the same blob (real deduplication). The multipart-upload state machine lives in its own `upload_jobs` table. See §6.1.
- **Atomic quota via `quota_counters` (C4).** Quota is no longer computed by `SUM()` over files. Each `(user_id, pool_id)` has one counter row holding `quota_bytes` and `used_bytes`, with a `CHECK (used_bytes <= quota_bytes)`. The `enforce_file_quota` trigger does a single atomic `UPDATE`; if it would breach the CHECK the write fails. Grant inserts/revocations sync `quota_bytes` automatically. The app never sums file sizes to check quota. See §7.
- **No hash chain in the write path (C8).** The application-side per-row SHA-256 chain is gone. `audit_log` is now an append-only, **range-partitioned** table (monthly partitions). Tamper-evidence is provided externally: a background job batches rows and records a signed digest in `external_audit_checkpoints` (anchored to CloudTrail/Datadog/Splunk). The app no longer computes `prev_hash`/`entry_hash`. See §9.5 and §10.
- **No PII in the audit log (PII).** `subject_user_email` was removed from `audit_log`. Audit rows carry UUIDs only. Resolve emails by joining `users` at read time (and only if the user still exists). See §10.
- **Email is pseudonymised on soft-delete (H12).** Instead of permanently blocking the email, a `BEFORE UPDATE` trigger hashes it to `del:<sha256>` when a user is soft-deleted, freeing the original address for re-registration. Reactivation therefore requires a **new** email. This changes the reactivation flow materially. See §5.3.
- **`soft_delete_user()` is now a cascade (C7).** One call revokes refresh tokens, API keys, shareable links, MFA methods, file shares (both directions), disables webhooks, soft-deletes all files, and pseudonymises the email — transactionally. The app calls one function. See §5.4.
- **RLS on every tenant table; default grants revoked (C3).** `PUBLIC` privileges are stripped. Four DB roles exist: `app_rw`, `app_admin`, `app_migrate` (BYPASSRLS, DDL only), `app_readonly`. Notably **`app_admin` is NOT bypassrls** — admins read cross-tenant data through explicit `admin_*` SECURITY DEFINER functions and admin-scoped RLS policies, not ambient superuser access. See §14.
- **Append-only financial + integrity tables (H3, H8).** `storage_grants`, `refunds`, `referral_events`, `grant_transfers`, `file_scan_results`, `external_audit_checkpoints` all reject `DELETE`, and `UPDATE` is blocked except controlled `revoked_at` transitions on grants. Refunds are capped so cumulative refunds can't exceed the original payment.
- **Ownership enforced by triggers, not trust (C1, C2, H4, H9).** Cross-entity ownership (file↔folder, file↔tag, gallery↔file, file_share owner↔file, grant transfer source/target, pool owner↔member) is verified by `BEFORE` triggers at write time. The app cannot insert a row that violates ownership even with a bug.
- **Shareable-link counter de-hotted (H4).** No `use_count` column to UPDATE on every access. Accesses are appended to a partitioned `share_link_accesses` log; `max_uses` is enforced by counting that log inside `validate_shareable_link()`.
- **UUIDv7 primary keys (M1).** `gen_uuidv7()` generates time-ordered UUIDs, keeping B-tree indexes hot on append-heavy tables. All IDs are still UUIDs over the wire.
- **Relational replacements for arrays (H7, M8).** `api_keys.allowed_ips[]` → `api_key_allowed_ips` table; `webhook_endpoints.subscribed_events[]` → `webhook_subscriptions` table.
- **Webhook secret encrypted at rest (C6).** `webhook_endpoints.encrypted_secret` (AES-256-GCM JSON) is the signing secret; `secret_sha256` is kept only for rotation verification.
- **Multi-row thumbnails & scans (H10).** `file_thumbnails` keyed by `(file_id, variant)` supports responsive sizes; `file_scan_results` keeps full per-engine history with a `file_scan_current` view for the latest verdict. `files.scan_status` remains as a denormalized current state.

---

## 1. Product Overview

A pay-once, own-forever personal cloud storage service. Users get 1 GiB free and buy additional 5 GiB blocks at S$11 each, with no subscription and no expiry. Files are stored in S3-compatible object storage as content-addressed blobs (deduplicated platform-side). Renderable files (images, PDFs, small text) are streamed directly to the client up to a configurable size cap; larger files get one-time download links. Every upload, download, delete, and payment is written to an immutable, partitioned audit log anchored by external checkpoints.

### Core differentiators
- **Pay once, keep forever** — no recurring billing, no dormant-account expiry
- **Transparent audit trail** — every action is visible to the user; tamper-evidence anchored externally
- **Developer-first** — scoped API keys, test/live environments, webhooks, SDK
- **Verifiable integrity** — SHA-256 content addressing per blob; users can verify locally
- **No-knowledge admin model** — admins see metadata, never file content; admin DB role is not superuser

---

## 2. Tech Stack (recommended)

| Layer | Choice | Notes |
|---|---|---|
| Runtime | Node.js 20 LTS + TypeScript | |
| Framework | Fastify | Plugin ecosystem, schema validation |
| ORM | Prisma or raw `pg` | RLS requires `SET LOCAL app.current_user_id` per request |
| Database | PostgreSQL 14+ | See schema.sql |
| Object storage | AWS S3 (or R2 / MinIO) | Presigned URLs for all transfers |
| Queue | BullMQ + Redis | Thumbnails, scans, webhook delivery, exports |
| Cache | Redis | Rate limiting, session hints, transform cache keys |
| Image processing | Sharp.js | Thumbnail generation, on-the-fly transforms |
| Malware scan | ClamAV (self-hosted) or VirusTotal API | Async, post-upload |
| Payments | Stripe (Checkout + Payment Intents) | One-time payments only |
| Email | Resend or SendGrid | Transactional only |
| CDN | CloudFront or Cloudflare | In front of S3 for renderable objects |
| Auth tokens | JWT (RS256, short-lived access) + refresh token rotation | |
| Password hashing | bcrypt (cost 12) | |
| MFA | TOTP (RFC 6238) via `otplib`; WebAuthn for passkeys | |

---

## 3. Feature Catalogue

### 3.1 Authentication
- F-AUTH-01 Email + password registration with email verification
- F-AUTH-02 Login with JWT access token (15 min TTL) + refresh token (30 day TTL, rotated)
- F-AUTH-03 Account reactivation flow for soft-deleted accounts — requires a **new** email, since the old one is pseudonymised on deletion (H12). The original email becomes immediately re-registerable as a fresh account.
- F-AUTH-04 Forgot password / email-based reset (token hashed, 1-hour TTL)
- F-AUTH-05 TOTP-based 2FA (RFC 6238, backup codes; max 10 unused codes per user, enforced by trigger)
- F-AUTH-06 Passkey / WebAuthn (FIDO2) as passwordless MFA option
- F-AUTH-07 Forced MFA step-up before sensitive operations (delete account, revoke grants)
- F-AUTH-08 Session listing and revocation (refresh_tokens table)
- F-AUTH-09 MFA credential JSONB shape is validated per method by DB CHECK constraints (H2): TOTP needs `{ciphertext,iv,key_id}`; passkey needs `{credentialId,publicKey,rpId}`; SMS needs `{phone_e164,iv,key_id}`. All secrets are app-encrypted (AES-256-GCM/KMS) before insert.

### 3.2 Storage & Quota
- F-STOR-01 1 GiB free tier + a personal `quota_counters` row, both created automatically on signup via DB trigger
- F-STOR-02 Purchase additional storage in 5 GiB units at S$11/unit, any quantity
- F-STOR-03 Purchases are one-time; quota never expires
- F-STOR-04 Real-time quota display via single-row `quota_counters` read (O(1), never a SUM)
- F-STOR-05 Upload blocked atomically when quota would be exceeded (single-row UPDATE against `CHECK (used_bytes <= quota_bytes)`)
- F-STOR-06 Gift a storage grant to another user by email (append-only `grant_transfers`; ownership verified by trigger)
- F-STOR-07 Transfer a storage grant to another user (source grant revoked, new grant issued; self-transfer blocked)
- F-STOR-08 Shared storage pools: pool owner allocates grants, members draw from pool
- F-STOR-09 Per-pool-member quota caps (`pool_members.quota_cap_bytes`)
- F-STOR-10 Pool owner is canonically enforced as a `pool_members` row with `role='owner'` (deferred constraint trigger)

### 3.3 Referral Program
- F-REF-01 Every user gets a unique referral code on signup
- F-REF-02 Sharing referral link: both referrer and new user receive 5 GiB free
- F-REF-03 Referral grants are permanent (not promotional/expiring)
- F-REF-04 A user can only be referred once; tracked in referral_events

### 3.4 File Management
- F-FILE-01 Upload any file type; presigned S3 PUT (or multipart) flow tracked in `upload_jobs`
- F-FILE-02 Max upload size configurable (default: no limit beyond quota)
- F-FILE-03 Automatic name collision resolution: cryptographic salt (`gen_name_salt()`) embedded in `stored_filename`; a CHECK constraint enforces that the salt is present in the stored name
- F-FILE-04 SHA-256 content addressing per blob; client can verify byte-identity
- F-FILE-05 Content deduplication is first-class: identical bytes resolve to one `storage_blobs` row (matched by `content_sha256`); the new `files` row sets `blob_id` to the existing blob and increments `ref_count`. Quota is still charged per logical file; the storage saving is platform-side. No bytes are re-uploaded on a dedup hit.
- F-FILE-06 Renderable files (images, PDF, small text) served via CDN presigned GET URL
- F-FILE-07 Non-renderable files: metadata (name, size, type, date, blob hash) displayed; download via one-time token
- F-FILE-08 Render size cap: default 25 MiB (configurable in app_config, typed `int_value`)
- F-FILE-09 Soft delete with 30-day retention window; restore within window (quota auto-refunded/recharged by trigger on status flip)
- F-FILE-10 Hard purge after retention window (background job); purging a file decrements its blob `ref_count`; blobs reaching `ref_count = 0` are swept and their S3 object deleted
- F-FILE-11 Bulk operations: multi-select delete, multi-select tag, multi-select move to folder
- F-FILE-12 Search files by name, tag, MIME type, date range
- F-FILE-13 Sort by: name, size, upload date, type

### 3.5 Client-Side Encryption (E2EE)
- F-ENC-01 Optional flag per upload: `client_encrypted: true`
- F-ENC-02 Server stores ciphertext + `encryption_hint` (algorithm, key_id, iv) — never the key
- F-ENC-03 Encrypted files: `is_renderable` forced false; thumbnails, transforms disabled; scan skipped
- F-ENC-04 Client decrypts locally after download using its own key material
- F-ENC-05 AES-256-GCM recommended; hint JSON: `{algo, key_id, iv_hex, tag_hex}`

### 3.6 Folders
- F-FOLD-01 Hierarchical folders (unlimited depth); materialized path stored
- F-FOLD-02 Name unique within a parent per user (active only)
- F-FOLD-03 Rename, move (updates path + all descendant paths)
- F-FOLD-04 Delete folder: soft-deletes folder; files inside are NOT auto-deleted (they become root-level)
- F-FOLD-05 Folder breadcrumb via path field

### 3.7 Tags
- F-TAG-01 User-defined tags with optional color
- F-TAG-02 Apply multiple tags to a file
- F-TAG-03 Filter file list by one or more tags (AND / OR mode)
- F-TAG-04 Tag management: create, rename, delete (removes from all files)

### 3.8 Thumbnails & Transforms
- F-THUMB-01 Auto-generate responsive thumbnails (e.g. 400w/800w/1200w WebP) for renderable images after upload (queued job). Each variant is its own `storage_blobs` object referenced from `file_thumbnails (file_id, variant)`.
- F-THUMB-02 On-the-fly transforms: `/files/:id/transform?w=&h=&format=&q=&fit=`
- F-THUMB-03 Transform results cached in `transform_cache` (each cached render is a blob); LRU eviction via background job using `last_accessed_at`
- F-THUMB-04 Transforms disabled for encrypted files and non-image MIME types
- F-THUMB-05 Supported output formats: webp, jpeg, png, avif

### 3.9 Malware Scanning
- F-SCAN-01 Every upload queued for async malware scan (ClamAV or VirusTotal); each scan is appended to `file_scan_results` (full per-engine history, append-only)
- F-SCAN-02 `files.scan_status` (denormalized current state): pending → queued → clean | infected | error | skipped. Latest per-engine verdict also available via the `file_scan_current` view.
- F-SCAN-03 Encrypted files: scan_status set to `skipped` immediately (server can't read ciphertext)
- F-SCAN-04 Infected files: status set to `soft_deleted`; user notified by email; audit event `file.scan_infected`
- F-SCAN-05 Files with `scan_status` not in (`clean`,`skipped`) cannot generate download links. Because scanning is per-blob, a dedup hit against an already-clean blob can skip re-scanning.

### 3.10 Sharing — Shareable Links
- F-SHL-01 Create a public link for any active file
- F-SHL-02 Optional: expiry date, max uses, download password, label
- F-SHL-03 Optional: view-only mode (`allow_download: false`) shows metadata + thumbnail only
- F-SHL-04 Anyone with the link sees: filename, size, type, uploader display name, thumbnail
- F-SHL-05 Password protected: client sends password; server bcrypt-verifies before serving
- F-SHL-06 Multi-use enforced from the access log, not a hot counter: every access appends a row to `share_link_accesses` (partitioned); `validate_shareable_link()` counts that log and rejects once `max_uses` is reached
- F-SHL-07 Revoke link at any time (`revoked_at`)
- F-SHL-08 Audit events: `share_link.created`, `share_link.accessed`, `share_link.downloaded`, `share_link.revoked`

### 3.11 Sharing — User-to-User (Account Shares)
- F-USH-01 Share a file with a specific registered user by email
- F-USH-02 Recipient sees shared files in a "Shared with me" tab
- F-USH-03 Recipient can request a download token for shared files
- F-USH-04 Owner can revoke share at any time
- F-USH-05 Optional expiry date per share
- F-USH-06 Only `read` permission supported (no write/delete by recipient)

### 3.12 Galleries
- F-GAL-01 Create a named gallery from any renderable files in the user's library
- F-GAL-02 Galleries have a unique URL slug
- F-GAL-03 Publish gallery as public (`is_public: true`); accessible without auth at `/g/:slug`
- F-GAL-04 Optional gallery password (bcrypt-verified, same pattern as shareable links)
- F-GAL-05 Reorder files within gallery (position field)
- F-GAL-06 Per-file caption
- F-GAL-07 Unpublish at any time (reverts to private)
- F-GAL-08 Non-renderable and encrypted files are silently excluded from gallery view

### 3.13 Webhooks
- F-WH-01 Register up to N webhook endpoint URLs per user (N configurable)
- F-WH-02 Subscribe to specific event types via the `webhook_subscriptions` table; each subscribed `event_type` is validated against the `audit_event_type` enum at insert (no free-text arrays)
- F-WH-03 Events delivered as signed HMAC-SHA256 HTTP POST; signature in `X-Signature-256` header. The signing secret is stored encrypted at rest (`encrypted_secret`, AES-256-GCM); `secret_sha256` exists only to verify the secret during rotation
- F-WH-04 Automatic retry: 5 attempts with exponential backoff (1m, 5m, 30m, 2h, 12h)
- F-WH-05 Delivery log: response status, body, timestamp per attempt (`webhook_deliveries`)
- F-WH-06 Test endpoint: sends a synthetic `ping` event on demand
- F-WH-07 live vs test environment separation (mirrors API key environment)

### 3.14 Developer SDK & API Keys
- F-SDK-01 Generate named API keys with scoped permissions
- F-SDK-02 live / test environment flag per key
- F-SDK-03 Scopes: `files:read`, `files:write`, `files:delete`, `files:download`, `shares:read`, `shares:write`, `galleries:read`, `galleries:write`, `webhooks:write`, `storage:read`
- F-SDK-04 Optional: per-key rate limit (req/min); IP allowlist via the `api_key_allowed_ips` table (CIDR rows, not an array); expiry
- F-SDK-05 Raw key shown once on creation; only SHA-256 stored
- F-SDK-06 SDK npm package (`@platform/storage-sdk`) with TypeScript types
- F-SDK-07 SDK methods: `upload()`, `download()`, `listFiles()`, `deleteFile()`, `getStorageStatus()`, `createShareLink()`, `createWebhook()`
- F-SDK-08 SDK supports Node.js (stream uploads) and browser (Blob/File uploads)
- F-SDK-09 Test environment: all operations real but isolated; no Stripe charges

### 3.15 Admin Panel
- F-ADM-01 Admin role flag on users table. The DB does **not** enforce a last-admin guard in v4 (`admin_set_role` only blocks changing your *own* role); the application must prevent demoting the final admin if you want that invariant.
- F-ADM-02 Suspend / unsuspend accounts. `admin_suspend_user()` wraps `suspend_user()`, which also revokes the target's active sessions. (No separate unsuspend SQL helper in v4 — unsuspend is a direct `UPDATE users SET status='active'` performed by the admin backend under its admin RLS policy, plus an audit insert.)
- F-ADM-03 Promote to admin / demote to user via `admin_set_role(target, role)`; changing your own role is blocked
- F-ADM-04 View any user's file metadata (admin reads go through the `app_admin` role's admin RLS policies / `admin_*` functions; never exposes blob storage keys)
- F-ADM-05 Soft-delete any user's account via `admin_soft_delete_user()` (re-attributes the audit row's actor to the admin). Per-file admin deletion is a normal soft delete performed under the admin role with an audit insert.
- F-ADM-06 Search users with `admin_list_users()` — **keyset pagination** (cursor = last `(created_at, id)`), capped at 200 rows/page
- F-ADM-07 Per-user storage summary via `admin_user_storage()` (single-row `quota_counters` read with pct_used)
- F-ADM-08 View cross-user audit log via the `audit_admin` RLS policy (admins see all rows)

### 3.16 Audit Log
- F-AUD-01 Append-only, **range-partitioned by month** (`audit_log_YYYY_MM`); UPDATE/DELETE blocked by trigger on all partitions
- F-AUD-02 Tamper-evidence is **external** (no in-row hash chain): a background job batches rows and writes a signed digest to `external_audit_checkpoints`, anchored to an external service (CloudTrail/Datadog/Splunk). Verification compares re-hashed batches against checkpoints.
- F-AUD-03 User's own audit feed: query `audit_log` directly under the `audit_self` RLS policy (rows where the user is actor or subject). No `my_audit_log()` function in v4.
- F-AUD-04 Admin-initiated actions on a user's account/files carry `subject_user_id = affected user`, so they appear in that user's own feed
- F-AUD-05 Snapshot fields: `file_name`, `file_size_bytes`, file/payment/pool UUIDs captured at event time. **No `subject_user_email`** (PII removed) — resolve emails by join at read time
- F-AUD-06 Cursor pagination on `(created_at, id)`; partition pruning keeps time-ranged queries fast

### 3.17 PDPA & Compliance
- F-PDPA-01 User can request full data export at any time
- F-PDPA-02 Export ZIP: account info JSON, file metadata JSON, audit log JSON, all file bytes
- F-PDPA-03 Export generated async (queue job); only the S3 object key is stored (`export_s3_key`), never a presigned URL — the URL is minted on demand with a ≤5-min TTL when the user clicks download
- F-PDPA-04 Export availability window 24 hours (`expires_at`)
- F-PDPA-05 Soft delete only for user-initiated account deletion; deletion pseudonymises the email (irreversible hash), satisfying erasure of the identifier while preserving UUID-only audit history
- F-PDPA-06 Automatic hard purge after configurable retention window (default 30 days)
- F-PDPA-07 Referral/billing data retained per legal requirements after account purge

---

## 4. System Architecture

```
Client (Browser / Mobile / SDK)
        │
        ▼
   API Gateway / Fastify
        │
   ┌────┴───────────────┐
   │                    │
PostgreSQL (RLS)     Redis
 roles:               (rate limits, job queues)
  app_rw                  │
  app_admin         BullMQ Workers
  app_readonly    ┌──────────────────────┐
  app_migrate     │  Thumbnail (variants) │
   │              │  Scanner (per-blob)   │
   │              │  Webhook deliver      │
   │              │  Export gen           │
   │              │  Blob sweep (refcount)│
   │              │  Audit checkpoint sign│
   │              │  Purge (files+accts)  │
   │              └──────────────────────┘
   │
   S3 / R2 ──── CDN ──── Client
```

**Connection roles.** The API backend connects as `app_rw` and is fully subject to RLS. Admin endpoints connect as `app_admin` (also RLS-bound, but with admin-scoped policies and `admin_*` SECURITY DEFINER helpers). Migrations run as `app_migrate` (BYPASSRLS, DDL only). Analytics/read replicas use `app_readonly`. There is **no superuser application path** — a compromised app credential still cannot read across tenants except where an admin policy explicitly allows it.

### Request lifecycle (JWT)
1. Client sends `Authorization: Bearer <access_token>`
2. Fastify plugin verifies RS256 JWT signature and expiry
3. Plugin sets `SET LOCAL app.current_user_id = '<uuid>'` on the DB connection (must be `SET LOCAL`, inside the request transaction, so it never leaks across pooled connections)
4. PostgreSQL RLS silently scopes all queries to that user
5. Response returned; DB connection released back to pool

### Request lifecycle (API Key)
1. Client sends `Authorization: Bearer sk_live_...` or `X-API-Key: sk_live_...`
2. Plugin computes SHA-256 of key, queries `api_keys` for match
3. Validates: not revoked, not expired, request IP ∈ `api_key_allowed_ips` (if any rows exist), env matches request path
4. Checks key has required scope (`api_key_scopes`) for the route
5. Sets GUC + continues (same as JWT path)

---

## 5. Auth Flows

### 5.1 Registration
```
POST /auth/register { email, password, display_name, referral_code? }

1. Validate email format, password strength (min 12 chars, 1 upper, 1 digit, 1 symbol)
2. Check users.email for uniqueness
   └─ A soft-deleted account no longer holds the email (it was hashed to
      'del:...'), so a previously-deleted address is simply available again.
   └─ If an ACTIVE/SUSPENDED user holds it → 409 { code: 'EMAIL_TAKEN' }
3. bcrypt(password, 12) → password_hash
4. INSERT users (id via gen_uuidv7())
     → AFTER INSERT trigger grant_free_tier() creates:
         • storage_grants (free_tier, 1 GiB)
         • quota_counters (user_id, pool_id=NULL, quota_bytes=1 GiB, used_bytes=0)
5. Generate referral_code (nanoid 8 chars), UPDATE users
6. Send verification email (token = SHA-256(uuid + secret), TTL 24h)
7. If referral_code provided (and referrer <> new user):
   a. Find referrer by referral_code
   b. INSERT storage_grants (referral_bonus, 5 GiB) for BOTH users
        → each grant's AFTER trigger bumps the matching quota_counters.quota_bytes
   c. INSERT referral_events (referrer_id, referred_id, grant ids)  [UNIQUE on referred_id]
   d. Log audit: referral.redeemed
8. Log audit: account.created
9. Return 201 { user_id, email, requires_verification: true }
```

### 5.2 Login
```
POST /auth/login { email, password, totp_code? }

1. Find user by email; check status = 'active' (suspended/soft_deleted → 403)
2. bcrypt.compare(password, hash) — constant-time
3. If MFA enrolled and verified (user_mfa_methods, verified=true, revoked_at IS NULL):
   a. If totp_code absent → 202 { mfa_required: true, mfa_challenge_token }
   b. Decrypt the TOTP secret (AES-256-GCM via KMS using credential.key_id),
      verify totp_code (30s window, 1 prior window allowed), OR accept a backup code
      (hash and match against mfa_backup_codes where used_at IS NULL; set used_at)
4. Generate access token (RS256 JWT, 15 min, sub=user_id, jti, role)
5. Generate refresh token (raw = crypto.randomBytes(32), store SHA-256; jti defaults in DB)
6. INSERT refresh_tokens
7. Return 200 { access_token, refresh_token, expires_in: 900 }
```

### 5.3 Account Reactivation (changed in v4)
Soft-delete pseudonymises the email (`del:<sha256>`), so the original address is gone and a returning user cannot reactivate "by email". Reactivation therefore needs the account UUID (e.g. from a recovery link emailed at deletion time, or an admin-assisted lookup) and a **new** email address.
```
POST /auth/reactivate { user_id, recovery_token, password, new_email }

1. Validate recovery_token (issued + emailed at deletion, hashed at rest, TTL e.g. 30d)
2. Load user by user_id; assert status = 'soft_deleted'
3. If purge_scheduled_at < now() → 410 { code: 'ACCOUNT_PURGED' }
4. bcrypt.compare(password) against the retained password_hash
5. Ensure new_email is not held by an active user
6. CALL reactivate_user(user_id, new_email)
     → sets status=active, email=new_email, email_verified=false,
       deleted_at=NULL, reactivated_at=now(); logs account.reactivated
7. Send verification email to new_email
8. Return 200 { access_token, refresh_token }
```
> Note: the user's files were soft-deleted during account deletion. If reactivation
> happens within the file retention window, run a restore pass to flip their files
> back to 'active' (quota is re-charged automatically by the files quota trigger).

### 5.4 Account Deletion (cascade)
```
DELETE /user/me   (requires MFA step-up)

1. Issue + store a recovery_token (hashed) and email it for possible reactivation
2. CALL soft_delete_user(user_id)  — single transactional function that:
     • revokes all refresh_tokens
     • revokes all api_keys
     • revokes all shareable_links
     • revokes all user_mfa_methods
     • disables all webhook_endpoints
     • revokes all file_shares (as owner AND as recipient)
     • soft-deletes all active files (quota auto-decremented by trigger)
     • sets users.status='soft_deleted' → pseudonymise_deleted_email trigger
       hashes the email and stamps deleted_at
     • inserts audit account.soft_deleted (actor_type='system')
3. Set purge_scheduled_at = now() + purge_retention_days (config)
4. Return 204
```

---

## 6. File Operation Flows

### 6.1 Upload (Presigned PUT)
```
Step 1 — Initiate
POST /files/upload
{
  filename: "photo.jpg",
  mime_type: "image/jpeg",
  size_bytes: 1048576,
  content_sha256_hex: "ab12...",   // client computes hash up-front (enables dedup)
  folder_id?: "uuid",
  pool_id?: "uuid",
  client_encrypted?: false
}

Server:
a. Auth. Pre-check available headroom from quota_counters
   (quota_bytes - used_bytes) for the relevant (user, pool); cheap O(1) read.
   This is advisory only — the authoritative gate is the atomic trigger in Step 3.
b. DEDUP LOOKUP: SELECT id FROM storage_blobs
     WHERE content_sha256 = $hash AND status='active'.
   ── HIT (bytes already on the platform):
        • Skip the S3 upload entirely.
        • Resolve a unique stored_filename: base + '_' + gen_name_salt()
          (retry on the (user_id, stored_filename) unique index if needed).
        • is_renderable = compute_is_renderable(mime, size, client_encrypted)
        • INSERT files (blob_id = existing blob, status='active', scan_status:
          copy 'clean' if the blob was already scanned clean, else 'pending').
          → files quota trigger atomically charges quota + increments ref_count.
        • Log audit file.upload. Return { file_id, deduped: true } — done, no Step 2/3.
   ── MISS (new bytes):
        • INSERT storage_blobs (content_sha256=$hash, size_bytes, storage_key=
          "blobs/{blob_id}/{...}", status='active', ref_count=0).  // ref bumped at file insert
        • INSERT files (blob_id=new blob, status='active', scan_status='pending',
          stored_filename with salt). The files quota trigger runs here and may
          throw quota_exceeded — see note.
        • INSERT upload_jobs (file_id, user_id, status='pending').
        • Presign S3 PUT (or initiate multipart; store upload_id in upload_jobs).
        • Return { file_id, upload_url | multipart_info, expires_at, deduped:false }.

   NOTE on ordering: because quota is charged at the files INSERT, either (a) insert
   the file first and let a quota_exceeded error roll the txn back before presigning,
   or (b) do the cheap headroom pre-check in step (a) and only materialize the row
   once the client confirms. The reference flow uses (a): file row + blob in one txn,
   presign only if it commits.

Step 2 — Client uploads bytes directly to S3 (no server bandwidth).
  Single PUT, or multipart: client uploads parts, server records etags in
  upload_jobs.parts_etags, then completes the multipart upload.

Step 3 — Confirm
POST /files/upload/complete { file_id, parts? }

Server:
a. HEAD (or CompleteMultipartUpload) on S3 → verify ContentLength == blob.size_bytes.
b. Verify the object's content hash matches storage_blobs.content_sha256
   (reject with HASH_MISMATCH and abort the blob if it differs).
c. UPDATE upload_jobs SET status='completed', completed_at=now().
d. (Quota was already charged at Step 1's file INSERT; nothing to do here.)
e. Enqueue: thumbnail_job (if image + renderable), scan_job (unless encrypted →
   set files.scan_status='skipped').
f. Log audit: file.upload (file_name, file_size_bytes).
g. Return full file metadata.
```

> **Encrypted uploads:** set `client_encrypted=true`; the DB CHECK forces
> `is_renderable=false`, the scan worker is skipped (`scan_status='skipped'`),
> and dedup still works on the *ciphertext* hash (two identical ciphertexts only
> dedup if they used the same key+IV, which is expected to be rare — that's fine).

### 6.2 Download (Renderable File)
```
GET /files/:id

Server:
a. Auth + RLS ensures file belongs to user (files_own / files_shared / files_pool policy)
b. Check files.status='active', upload_jobs completed, scan_status IN ('clean','skipped')
c. Resolve blob: JOIN storage_blobs ON files.blob_id
d. If is_renderable:
     presigned_get_url = S3.getSignedUrl(blob.storage_key, TTL=300s)
     Return file metadata + { content_url: presigned_get_url }
e. Log audit: file.download
```

### 6.3 Download (Non-Renderable — One-Time Token)
```
POST /files/:id/download-link
{ bind_ip?: true, ttl_seconds?: 3600 }

Server:
a. Auth + file accessible under RLS; scan_status IN ('clean','skipped')
b. raw_token = crypto.randomBytes(32)
c. INSERT file_download_tokens { token_sha256=SHA256(raw_token), expires_at,
     user_id, file_id, issued_by_actor, bind_ip? }
d. Log audit: download_link.issued
e. Return { token: raw_token_base64url, expires_at }

GET /download/:token  (no auth required — token IS the credential)

Server:
a. hash = SHA256(token)
b. file_id = consume_download_token(hash, request_ip)
     — atomic: SELECT ... FOR UPDATE SKIP LOCKED, checks unconsumed + unexpired +
       IP binding, sets consumed_at, and writes the download_link.consumed audit
       row itself. Returns NULL on any failure.
c. If null → 404
d. Resolve blob.storage_key; generate presigned S3 GET URL (TTL 30s)
e. 302 redirect to presigned URL
```

### 6.4 Soft Delete & Restore
```
DELETE /files/:id
a. Auth + ownership
b. UPDATE files SET status='soft_deleted', deleted_at=now()
     → files quota trigger decrements used_bytes by blob size
c. Log audit: file.delete
d. Return 204

POST /files/:id/restore
a. Auth + ownership, check deleted_at IS NOT NULL AND within retention window
b. UPDATE files SET status='active', deleted_at=NULL
     → quota trigger re-charges used_bytes (may fail with QUOTA_EXCEEDED if the
       user filled the space in the meantime — surface that to the user)
c. Log audit: file.restore
d. Return file metadata
```

### 6.5 Image Transform
```
GET /files/:id/transform?w=300&h=300&format=webp&q=85&fit=cover

Server:
a. Auth + file accessible; verify is_renderable=true, mime starts with 'image/', NOT encrypted
b. Canonicalize params → params_json (sorted keys, defaults filled)
c. params_hash = SHA256(params_json)
d. Check transform_cache (file_id, params_hash)
   └─ HIT: UPDATE last_accessed_at; presign GET on the cached transform's blob
   └─ MISS:
      i.   Resolve source via files.blob_id → storage_blobs.storage_key; download
      ii.  Sharp.js transform
      iii. Upload result to S3 ("transforms/{file_id}/{params_hash}.{format}") and
           INSERT a storage_blobs row for it
      iv.  INSERT transform_cache (file_id, params_hash, params, blob_id, size_bytes)
      v.   Return presigned GET URL
```
> Eviction worker deletes `transform_cache` rows past their `last_accessed_at`
> TTL and removes the associated transform blobs.

---

## 7. Storage & Quota Flows

### 7.1 Purchase Storage
```
POST /storage/purchase { units: 3 }

Server:
a. Compute amount = units * config_int('unit_price_cents')
b. Ensure billing_customers row; create Stripe customer if needed
c. Create Stripe Checkout Session (mode='payment', line_items=[{price, quantity}])
d. INSERT payments { status='pending', units_purchased, unit_price_cents,
     bytes_granted = units * config_int('unit_size_bytes') }
   (no stripe_customer_id column in v4 — derive via billing_customers)
e. Return { checkout_url }

Stripe Webhook: POST /webhooks/stripe
Event: checkout.session.completed
a. Verify Stripe signature
b. Idempotency: INSERT stripe_webhook_events (id) — if it already exists, stop
c. UPDATE payments SET status='succeeded', succeeded_at=now()
     (CHECK enforces succeeded_at present exactly when status='succeeded')
d. INSERT storage_grants (purchase, bytes = units * 5 GiB, payment_id)
     → sync_quota_on_grant trigger raises quota_counters.quota_bytes automatically.
       The app does NOT touch quota_counters directly.
e. Log audit: payment.succeeded
f. UPDATE stripe_webhook_events SET processed_at=now()
```

### 7.2 Gift / Transfer a Grant
```
POST /storage/gift { to_email: "friend@example.com", grant_id: "uuid" }   // transfer_type='gift'

Server (single transaction):
a. Find recipient by email (must be active). Reject if recipient == caller (self-transfer
   is also blocked by a CHECK on grant_transfers).
b. Revoke source grant: UPDATE storage_grants SET revoked_at=now() WHERE id=grant_id
     AND user_id=caller AND revoked_at IS NULL
     → grants_allow_revoke_only trigger permits only the revoked_at transition
     → sync_quota_on_grant trigger lowers caller's quota_bytes by the grant size
c. INSERT new storage_grants for recipient
     (grant_type per policy, source_user_id=caller)
     → trigger raises recipient's quota_bytes
d. INSERT grant_transfers (from_user_id, to_user_id, source_grant_id, new_grant_id,
     transfer_type)  — append-only; an ownership trigger verifies the source grant
     belongs to the sender and the new grant belongs to the recipient
e. Log audit: grant.gifted (or grant.transferred)
f. Notify recipient by email
```
> All of grants, transfers, referrals are append-only (no UPDATE except the single
> `revoked_at` flip on grants; no DELETE). "Removing" storage = revoking a grant.

### 7.3 Storage Pool
```
POST /pools { name: "Family Storage" }
→ In ONE transaction: INSERT storage_pools (owner_id=caller) AND
  INSERT pool_members (pool_id, user_id=caller, member_role='owner').
  The deferred constraint trigger pools_owner_member_check verifies at COMMIT that
  the owner exists as a member with role='owner' — so both inserts must be in the
  same txn.

POST /pools/:id/members { email: "partner@example.com", quota_cap_bytes?: 2147483648 }
→ INSERT pool_members (member_role='member', accepted_at=null); send invite email

POST /pools/:id/members/accept (recipient clicks email link)
→ UPDATE pool_members SET accepted_at=now()

POST /pools/:id/grants { grant_id: "uuid" }
→ Allocate a personal grant to the pool. Because grants are append-only and
  pool allocation changes which quota_counters row a grant feeds, implement this as:
    • revoke the personal grant (revoked_at) — lowers personal quota_bytes
    • insert an equivalent grant with pool_id set — raises the pool's quota_counters row
  Both steps fire sync_quota_on_grant. Pool quota = storage_pool_quota_bytes(pool_id).
→ Pool members uploading with pool_id set draw from the pool's counter, capped per
  member by pool_members.quota_cap_bytes (enforce the cap in the app at upload time;
  the DB counter enforces the pool total).
```

---

## 8. Sharing Flows

### 8.1 Create a Shareable Link
```
POST /files/:id/share/link
{
  expires_at?: "2025-12-31T00:00:00Z",
  max_uses?: 10,
  password?: "secret123",
  label?: "Client preview",
  allow_download?: true
}

Server:
a. Auth + file ownership
b. raw_token = nanoid(32) (URL-safe)
c. token_sha256 = SHA256(raw_token)
d. password_hash = password ? bcrypt(password, 12) : null
e. INSERT shareable_links (no use_count column in v4)
f. Log audit: share_link.created
g. Return { token: raw_token, url: "https://app.com/s/{raw_token}", ...link_meta }

Public Access / Download: POST /s/:token/access   (and password POST /s/:token/verify)
a. token_sha256 = SHA256(token)
b. file_id = validate_shareable_link(token_sha256, ip, user_agent)
     — checks revoked/expired/IP-bind, enforces max_uses by COUNTING the
       share_link_accesses log (not a hot counter), APPENDS an access row, and
       writes the share_link.accessed audit row. Returns file_id or NULL.
c. If password_hash set: require a verified password first (bcrypt.compare); only
   then call validate_shareable_link.
d. For metadata view: return filename, size, type, uploader display name, thumbnail_url.
e. For download: if allow_download=false → 403; else presign GET on the file's blob
   (or mint a one-time token). Log audit: share_link.downloaded.
```
> v4 separates "validate/record access" (the SQL function, append-only) from
> "serve bytes" (app presign). There is no `consume_shareable_link` in v4 — use
> `validate_shareable_link`. `max_uses` counts rows in `share_link_accesses`.

### 8.2 Gallery
```
POST /galleries { title: "Summer 2025", slug: "summer-2025", is_public: false }
→ slug is unique PER USER (uq_gallery_slug_per_user), so two users can both have
  "summer-2025". Public URLs must therefore be namespaced, e.g. /g/:user/:slug
  or a separate globally-unique public_slug you assign at publish time.

POST /galleries/:id/files { file_ids: [...], positions: [...] }
→ INSERT gallery_files; a trigger rejects any file not owned by the gallery owner.
  The app should also pre-filter to renderable, non-encrypted files (DB allows any
  owned file, but non-renderable ones won't display).

POST /galleries/:id/publish → UPDATE galleries SET is_public=true; audit gallery.published

Public Access: GET /g/:slug (no auth)
→ The galleries_public RLS policy exposes rows WHERE is_public=true for SELECT, so an
  unauthenticated read path can fetch them. Resolve the slug within the owning user,
  return meta + ordered {file_id, thumbnail_url, caption}. No full-size URLs.
```

---

## 9. Webhook Flow

### 9.1 Delivery
```
When an audit_log INSERT occurs (any table operation):
  Post-commit hook (Fastify / pg NOTIFY → Redis pub/sub):
    1. Find target endpoints by JOIN:
         webhook_endpoints e
         JOIN webhook_subscriptions s ON s.endpoint_id = e.id
        WHERE e.user_id = subject_user_id
          AND s.event_type = <event_type>      -- relational, enum-validated
          AND e.enabled = true
    2. For each endpoint, enqueue webhook_delivery_job

webhook_delivery_job:
  1. Build payload { id: delivery_id, type: event_type, created_at, data: {...} }
  2. Decrypt the endpoint signing secret:
       AES-256-GCM decrypt webhook_endpoints.encrypted_secret using its key_id (KMS)
  3. Sign: HMAC-SHA256(raw_secret, JSON.stringify(payload)) → hex
  4. POST endpoint.url with headers:
       Content-Type: application/json
       X-Signature-256: sha256=<hex>
       X-Delivery-ID: delivery_id
  5. INSERT/UPDATE webhook_deliveries with attempt + response
  6. If 2xx: set delivered_at=now()
  7. If non-2xx or timeout (10s): set next_retry_at (1m,5m,30m,2h,12h), attempt_count++
       After 5 attempts: audit webhook.delivery_failed; disable endpoint if >3 consecutive failures
```
> The raw signing secret is returned to the user exactly once at endpoint creation.
> The DB stores only `encrypted_secret` (for signing) and `secret_sha256` (for
> rotation verification). Never log or echo the raw secret.

### 9.2 Client Verification
```javascript
// Verify incoming webhook in SDK / user's server
const sig = req.headers['x-signature-256'].replace('sha256=','');
const expected = crypto.createHmac('sha256', webhookSecret)
                       .update(JSON.stringify(req.body))
                       .digest('hex');
if (!crypto.timingSafeEqual(Buffer.from(sig,'hex'), Buffer.from(expected,'hex'))) {
  return res.status(401).send('Invalid signature');
}
```

### 9.5 Audit Checkpoint Signing (tamper-evidence, v4)
```
checkpoint_job (cron, e.g. every 5 min):
  1. last = SELECT COALESCE(MAX(to_audit_id), 0) FROM external_audit_checkpoints
  2. batch = SELECT * FROM audit_log WHERE id > last ORDER BY id ASC LIMIT N
  3. If batch empty → exit
  4. canonical = deterministic JSON serialization of batch
  5. batch_sha256 = SHA256(canonical)
  6. Publish batch_sha256 to the external anchor (CloudTrail/Datadog/Splunk);
     capture its returned reference (ARN / event id) → external_ref
  7. INSERT external_audit_checkpoints
       (from_audit_id, to_audit_id, row_count, batch_sha256, external_ref)
     — append-only; UPDATE/DELETE blocked by trigger.

verify_job (on demand / periodic):
  For each checkpoint, re-select the same audit_log id range, re-serialize,
  re-hash, and compare to batch_sha256. A mismatch means audit_log was altered
  out-of-band (which the append-only triggers already prevent through SQL, so a
  mismatch implies a deeper compromise — alert security).
```

---

## 10. Admin Flows

All admin routes require `Authorization: Bearer <admin_jwt>` where the decoded token has `role: 'admin'`, and the admin backend connects as the `app_admin` DB role. Every admin SQL helper calls `require_admin()` (which re-checks `users.role` for the current GUC user) — so privilege is verified at the SQL layer, not just trusted from the JWT.

```
GET    /admin/users?search=&status=&limit=50&cursor_at=&cursor_id=
         → admin_list_users(search, status, limit, cursor_at, cursor_id)
           KEYSET pagination: pass back the last row's (created_at, id) as the next
           cursor. Capped at 200/page. (No offset paging; no role filter param in v4.)
GET    /admin/users/:id/storage        → admin_user_storage(id) {quota,used,available,pct}
POST   /admin/users/:id/suspend        → admin_suspend_user(id, reason)  (also kills sessions)
POST   /admin/users/:id/unsuspend      → UPDATE users SET status='active' (admin role) + audit
POST   /admin/users/:id/promote        → admin_set_role(id, 'admin')   (cannot target self)
POST   /admin/users/:id/demote         → admin_set_role(id, 'user')    (cannot target self)
POST   /admin/users/:id/soft-delete    → admin_soft_delete_user(id)    (cascade + re-attributed audit)
GET    /admin/users/:id/files          → SELECT under app_admin RLS (metadata; no blob keys)
DELETE /admin/users/:id/files/:file_id → UPDATE files SET status='soft_deleted' (admin role) + audit
GET    /admin/audit?user_id=&before=&limit=100
         → SELECT from audit_log under the audit_admin policy (admins see all rows)
GET    /admin/audit/checkpoints        → list external_audit_checkpoints
POST   /admin/audit/verify             → re-hash audit batches vs checkpoints (see §9.5)
```

**Notes for the build agent:**
- v4 has **no last-admin guard** in SQL. If you want "can't remove the final admin", enforce it in the `/demote` handler before calling `admin_set_role`.
- `admin_set_role` blocks changing **your own** role but does not block suspending yourself; add an app-level guard if desired.
- There is no `admin_view_audit_log()` / `admin_list_user_files()` / `my_audit_log()` function in v4 — admin reads go through the `app_admin` role's RLS policies (`users_admin`, `billing_admin`, `audit_admin`) and the `admin_*` helpers listed above. Blob storage keys are simply never selected into admin responses.
- Admin actions carry `subject_user_id = affected user`, so they appear in that user's own `/audit` feed. Transparency is intentional.

---

## 11. Full API Reference

### Auth
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | /auth/register | — | Register new account |
| POST | /auth/login | — | Login; returns tokens |
| POST | /auth/refresh | refresh_token | Rotate refresh token |
| POST | /auth/logout | JWT | Revoke refresh token |
| GET  | /auth/verify-email | query:token | Verify email address |
| POST | /auth/forgot-password | — | Send reset email |
| POST | /auth/reset-password | query:token | Reset password |
| POST | /auth/reactivate | — | Reactivate by `{user_id, recovery_token, password, new_email}` (old email is gone) |
| POST | /auth/mfa/totp/setup | JWT | Returns TOTP secret + QR URI |
| POST | /auth/mfa/totp/verify | JWT | Verifies + enables TOTP |
| GET  | /auth/mfa/backup-codes | JWT | Lists (hashed) backup codes |
| POST | /auth/mfa/backup-codes/regenerate | JWT | Regenerates 10 new codes |
| GET  | /auth/sessions | JWT | Lists active refresh tokens |
| DELETE | /auth/sessions/:jti | JWT | Revokes a session |

### User
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /user/me | JWT | Profile + storage summary |
| PATCH | /user/me | JWT | Update display_name, avatar |
| DELETE | /user/me | JWT + MFA | Soft delete account |
| POST | /user/export | JWT | Request PDPA data export |
| GET | /user/export/:id | JWT | Poll export status + get URL |

### Storage
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /storage/summary | JWT / API | Quota + used + available (single-row read) |
| GET | /storage/grants | JWT | List all grants (active + revoked) |
| POST | /storage/purchase | JWT | Create Stripe Checkout |
| GET | /storage/payments | JWT | Payment history |
| POST | /storage/gift | JWT | Gift/transfer a grant by `{to_email, grant_id, transfer_type}` |
| GET | /referrals | JWT | Referral stats + code |

### Files
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /files | JWT / API | List files (with filter/sort/search) |
| POST | /files/upload | JWT / API | Initiate upload → presigned URL |
| POST | /files/upload/complete | JWT / API | Confirm upload complete |
| GET | /files/:id | JWT / API | File metadata + content_url (if renderable) |
| DELETE | /files/:id | JWT / API | Soft delete |
| POST | /files/:id/restore | JWT | Restore from trash |
| GET | /files/:id/download | JWT / API | Metadata only; returns { can_download, link_url? } |
| POST | /files/:id/download-link | JWT / API | Issue one-time download token |
| GET | /download/:token | — | Consume token → redirect to S3 |
| GET | /files/:id/transform | JWT / API | On-the-fly image transform |
| GET | /files/:id/thumbnail | JWT / API | Thumbnail URL |

### Folders
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /folders | JWT | List root folders |
| GET | /folders/:id | JWT | Folder detail + children |
| POST | /folders | JWT | Create folder |
| PATCH | /folders/:id | JWT | Rename / move |
| DELETE | /folders/:id | JWT | Soft delete folder |
| GET | /folders/:id/files | JWT | Files in folder |

### Tags
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /tags | JWT | List all user tags |
| POST | /tags | JWT | Create tag |
| PATCH | /tags/:id | JWT | Rename / recolor |
| DELETE | /tags/:id | JWT | Delete tag (removes from files) |
| POST | /files/:id/tags | JWT | Apply tag(s) to file |
| DELETE | /files/:id/tags/:tag_id | JWT | Remove tag from file |

### Sharing
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /files/:id/share/links | JWT | List shareable links for file |
| POST | /files/:id/share/link | JWT / API | Create shareable link |
| DELETE | /share/links/:id | JWT | Revoke shareable link |
| POST | /files/:id/share/user | JWT | Share with specific user |
| GET | /files/shared-with-me | JWT | Files shared with current user |
| DELETE | /file-shares/:id | JWT | Revoke user share |
| GET | /s/:token | — | Public: view shared file |
| POST | /s/:token/verify | — | Public: submit link password |
| POST | /s/:token/download | — | Public: download via link |

### Galleries
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /galleries | JWT | List user's galleries |
| POST | /galleries | JWT | Create gallery |
| PATCH | /galleries/:id | JWT | Update title/description/slug |
| DELETE | /galleries/:id | JWT | Delete gallery |
| POST | /galleries/:id/publish | JWT | Set is_public=true |
| POST | /galleries/:id/unpublish | JWT | Set is_public=false |
| POST | /galleries/:id/files | JWT | Add files to gallery |
| DELETE | /galleries/:id/files/:file_id | JWT | Remove file from gallery |
| PATCH | /galleries/:id/files/:file_id | JWT | Update caption / position |
| GET | /g/:slug | — | Public: view gallery |

### Pools
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /pools | JWT | List pools user belongs to |
| POST | /pools | JWT | Create pool |
| PATCH | /pools/:id | JWT | Rename |
| DELETE | /pools/:id | JWT | Delete pool (owner only) |
| GET | /pools/:id/storage | JWT | Pool quota + usage |
| POST | /pools/:id/members | JWT | Invite member |
| POST | /pools/:id/members/accept | JWT (invitee) | Accept invite |
| DELETE | /pools/:id/members/:user_id | JWT | Remove member |
| POST | /pools/:id/grants | JWT | Allocate grant to pool |

### API Keys
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /api-keys | JWT | List keys (prefix only, no raw) |
| POST | /api-keys | JWT | Create key (returns raw key ONCE) |
| PATCH | /api-keys/:id | JWT | Update label / rate_limit / allowed_ips |
| DELETE | /api-keys/:id | JWT | Revoke key |

### Webhooks
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /webhooks | JWT / API | List endpoints |
| POST | /webhooks | JWT / API | Register endpoint |
| PATCH | /webhooks/:id | JWT / API | Update subscriptions / enable |
| DELETE | /webhooks/:id | JWT / API | Delete endpoint |
| GET | /webhooks/:id/deliveries | JWT / API | Delivery log |
| POST | /webhooks/:id/test | JWT / API | Send test ping |

### Audit
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /audit | JWT | User's own audit feed (paginated) |

### Admin
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | /admin/users | JWT (admin) | Search + list users (keyset: `cursor_at`,`cursor_id`; max 200) |
| GET | /admin/users/:id/storage | JWT (admin) | Quota/used/available/pct (`admin_user_storage`) |
| POST | /admin/users/:id/suspend | JWT (admin) | Suspend + kill sessions (`admin_suspend_user`) |
| POST | /admin/users/:id/unsuspend | JWT (admin) | Unsuspend (admin-role UPDATE + audit) |
| POST | /admin/users/:id/promote | JWT (admin) | Promote (`admin_set_role`; not self) |
| POST | /admin/users/:id/demote | JWT (admin) | Demote (`admin_set_role`; not self) |
| POST | /admin/users/:id/soft-delete | JWT (admin) | Cascade soft-delete (`admin_soft_delete_user`) |
| GET | /admin/users/:id/files | JWT (admin) | File metadata (no blob keys) |
| DELETE | /admin/users/:id/files/:file_id | JWT (admin) | Soft-delete user's file |
| GET | /admin/audit | JWT (admin) | Cross-user audit log (`audit_admin` policy) |
| GET | /admin/audit/checkpoints | JWT (admin) | List external audit checkpoints |
| POST | /admin/audit/verify | JWT (admin) | Re-hash batches vs checkpoints |

### Stripe Webhooks
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | /webhooks/stripe | Stripe-sig | Handle Stripe events |

---

## 12. Developer SDK (`@platform/storage-sdk`)

### Installation
```bash
npm install @platform/storage-sdk
```

### Authentication
```typescript
import { StorageClient } from '@platform/storage-sdk';

// Live environment
const client = new StorageClient({ apiKey: 'sk_live_abc123' });

// Test environment (no real storage charges, isolated namespace)
const testClient = new StorageClient({ apiKey: 'sk_test_xyz789', environment: 'test' });
```

### Upload
```typescript
// Node.js — stream from disk
const { file } = await client.upload({
  file: fs.createReadStream('./photo.jpg'),
  filename: 'photo.jpg',
  mimeType: 'image/jpeg',
  folderId: 'optional-folder-uuid',
});
console.log(file.id, file.isRenderable, file.contentUrl);

// Browser — from File input
const { file } = await client.upload({
  file: inputElement.files[0],
  onProgress: (pct) => updateProgressBar(pct),
});
```

### List & Download
```typescript
const { files, total } = await client.listFiles({
  folderId: 'uuid',
  tags: ['invoice'],
  mimeType: 'application/pdf',
  sort: 'uploaded_at:desc',
  page: 1,
  limit: 20,
});

// Renderable file: get direct URL
const { contentUrl } = await client.getFile('file-uuid');

// Non-renderable: get one-time download link
const { downloadUrl, expiresAt } = await client.getDownloadLink('file-uuid');
```

### Shareable Link
```typescript
const { url, token } = await client.createShareLink('file-uuid', {
  expiresAt: new Date('2025-12-31'),
  maxUses: 5,
  allowDownload: true,
});
```

### Webhook Registration
```typescript
const endpoint = await client.createWebhook({
  url: 'https://myserver.com/hooks/storage',
  events: ['file.upload', 'file.delete', 'payment.succeeded'],
});
// Store endpoint.secret securely — shown only once
```

### Storage Status
```typescript
const { quotaBytes, usedBytes, availableBytes, grants } = await client.getStorageStatus();
```

---

## 13. Business Rules

- **Quota (authoritative):** Each `(user_id, pool_id)` has one `quota_counters` row. `storage_quota_bytes()` / `storage_used_bytes()` are O(1) single-row reads, NOT sums over files. The `enforce_file_quota` trigger does a single atomic `UPDATE quota_counters SET used_bytes = used_bytes + delta`; the `CHECK (used_bytes <= quota_bytes)` rejects an over-quota write (0 rows changed → `quota_exceeded`). The app must never compute quota by summing file sizes, and must never write `quota_counters` directly for quota changes — grant triggers maintain `quota_bytes`, file triggers maintain `used_bytes`.
- **Name collisions:** Resolved server-side with `gen_name_salt()` (cryptographic). The salt is embedded in `stored_filename`, and a CHECK enforces its presence. Client always receives the final `stored_filename`.
- **Deduplication:** Bytes are content-addressed in `storage_blobs` keyed by `content_sha256` (one active blob per hash). A new file pointing at an existing blob increments `ref_count`; no re-upload occurs. Quota is charged per logical file regardless of dedup. Purging the last referencing file (`ref_count → 0`) makes the blob eligible for the sweep worker.
- **Download tokens:** One-time use; consumed atomically via `consume_download_token()` (`FOR UPDATE SKIP LOCKED`, checks unconsumed/unexpired/IP-bind, writes its own audit row). Invalid/expired/used → returns NULL → API responds 404 without revealing the reason.
- **Shareable links:** No hot counter. `validate_shareable_link()` appends to `share_link_accesses` and enforces `max_uses` by counting that log. Metadata view and download both record an access; gate downloads additionally on `allow_download`.
- **Scan gate:** Files with `scan_status` not in (`clean`,`skipped`) cannot generate download links. Scanning is per-blob, so a dedup hit on an already-clean blob can inherit `clean`.
- **Referrals:** Each person can be referred once (UNIQUE on `referred_id`); self-referral blocked by CHECK. Bonus = 5 GiB each, permanent, applied as `referral_bonus` grants that raise both quota counters.
- **Append-only ledgers:** `storage_grants` (only the `revoked_at` transition is allowed; no DELETE), `refunds`, `referral_events`, `grant_transfers`, `file_scan_results`, `external_audit_checkpoints`, and `audit_log` all reject mutation. "Removing" storage = revoking a grant.
- **Refund cap:** A trigger rejects any refund whose cumulative total would exceed the original payment amount.
- **Last admin guard:** NOT enforced by the DB in v4 (`admin_set_role` only blocks changing your own role). Enforce "keep ≥1 admin" in the application if required.
- **Soft delete vs hard purge:** `DELETE /user/me` → `soft_delete_user()` cascade (revokes tokens/keys/links/MFA/shares, disables webhooks, soft-deletes files, pseudonymises email). Purge is a background job after `purge_retention_days` (default 30). No endpoint hard-deletes immediately.
- **Email reuse:** Soft-delete hashes the email to `del:<sha256>` (trigger), freeing the original address for a brand-new registration. Reactivating the old account needs a new email + recovery token.
- **Pool quota:** A file with `pool_id` set draws from the pool's counter, not the user's personal counter. Pool owner is canonically a `pool_members` row with `role='owner'` (deferred constraint trigger → create pool + owner-member in one transaction).
- **Ownership invariants (DB-enforced):** file↔folder, file↔tag, gallery↔file, file_share owner↔file, grant-transfer source/target, pool owner↔member — all verified by triggers. The app cannot persist a cross-owner row even with a bug.
- **E2EE files:** `client_encrypted=true` forces `is_renderable=false` (CHECK), `scan_status='skipped'`. Server never receives the key; `encryption_hint` is informational.

---

## 14. Security Model

### Authentication
- Access tokens: RS256 JWT, 15-minute TTL, signed with rotating keypair (private key in KMS)
- Refresh tokens: 256-bit random, stored as SHA-256 only, 30-day TTL, rotated on use; `jti` ties to the JWT
- API keys: 256-bit random, stored as SHA-256 only; prefix shown in UI; full key shown once
- MFA secrets and webhook signing secrets are app-encrypted (AES-256-GCM, KMS) before insert; the DB validates their JSON shape but never holds plaintext

### Authorization layers (defense in depth)
1. **JWT / API key verification** — Fastify plugin, before any handler
2. **Scope check** — for API key routes, per-route scope assertion against `api_key_scopes`; IP allowlist against `api_key_allowed_ips`
3. **PostgreSQL RLS on every tenant table** — `SET LOCAL app.current_user_id` per request scopes all reads/writes. `PUBLIC` privileges are revoked; the app connects as `app_rw` (RLS-bound).
4. **Admin path is RLS-bound too** — `app_admin` is **not** BYPASSRLS. Cross-tenant admin access comes from explicit admin RLS policies (`users_admin`, `audit_admin`, …) and `require_admin()`-gated SECURITY DEFINER helpers, all of which audit. Only `app_migrate` has BYPASSRLS, and it does DDL, not request handling.

### Admin content isolation
Admin reads never select `storage_blobs` keys (`storage_backend/bucket/key`) into responses, and no admin function mints download tokens for another user's file — so admins see metadata and integrity hashes but never the bytes. Because physical bytes are isolated in `storage_blobs` behind `blob_id`, "show metadata, never content" is a structural property, not just a query convention.

### Rate limiting
- Login: 10 req/min per IP (Redis sliding window)
- Email-sensitive endpoints (forgot-password, verify, reactivate): 3 req/15min per email/IP
- Upload initiation: per API key `rate_limit_rpm` (default 60)
- Download token generation: 30/min per user
- Public share/gallery access: per-IP throttle to deter token brute-forcing

### Headers
```
Content-Security-Policy: default-src 'self'; img-src * data:; frame-ancestors 'none'
X-Content-Type-Options: nosniff
X-Frame-Options: DENY
Strict-Transport-Security: max-age=63072000; includeSubDomains
```

---

## 15. Compliance (PDPA Singapore)

- **Purpose limitation:** Storage + payment processing only; no analytics resale
- **Data minimisation:** Only email, password hash, display name collected at registration
- **Retention:** User-defined content retained for life of account + 30-day post-deletion window
- **Right to access:** `GET /user/export` generates full export ZIP within 30 min
- **Right to correction:** `PATCH /user/me`
- **Right to erasure:** `DELETE /user/me` soft-deletes; purge scheduled at 30 days; referral/billing records retained per legal minimum (5 years financial, then anonymised)
- **Breach notification:** Audit log provides event timeline; security@ contact required in policy
- **Data residency:** Configure S3 bucket region to `ap-southeast-1` (Singapore)

---

## 16. Environment Variables

```bash
# App
NODE_ENV=production
PORT=3000
API_BASE_URL=https://api.yourdomain.com

# Database
DATABASE_URL=postgresql://app_rw:password@host:5432/storage_db
DATABASE_ADMIN_URL=postgresql://app_admin:password@host:5432/storage_db

# JWT
JWT_PRIVATE_KEY_PEM=...       # RS256 private key (PEM)
JWT_PUBLIC_KEY_PEM=...        # RS256 public key (PEM)
JWT_ACCESS_TTL_SEC=900
JWT_REFRESH_TTL_SEC=2592000

# S3
S3_BUCKET=yourbrand-storage
S3_REGION=ap-southeast-1
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
S3_ENDPOINT=https://...       # For R2/MinIO

# CDN
CDN_BASE_URL=https://cdn.yourdomain.com

# Redis
REDIS_URL=redis://localhost:6379

# Stripe
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_UNIT_PRICE_ID=price_...   # Created in Stripe dashboard

# Email
EMAIL_FROM=noreply@yourdomain.com
RESEND_API_KEY=re_...

# Security
BCRYPT_ROUNDS=12
ENCRYPTION_KEY=...             # AES-256 key for MFA secret encryption at rest

# Features
MAX_RENDER_BYTES=26214400
UNIT_PRICE_CENTS=1100
FREE_TIER_BYTES=1073741824
REFERRAL_BONUS_BYTES=5368709120
PURGE_RETENTION_DAYS=30
WEBHOOK_MAX_ENDPOINTS=10
```

---

## 17. Background Jobs (BullMQ)

| Queue | Trigger | Task |
|---|---|---|
| `thumbnail` | Upload confirmed, image renderable | Sharp.js → multiple variants (400w/800w/1200w); each variant uploaded as a `storage_blobs` object; INSERT `file_thumbnails (file_id, variant)` |
| `scan` | Upload confirmed, not encrypted | Scan the **blob**; INSERT `file_scan_results`; UPDATE `files.scan_status`; soft-delete + notify if infected. Skip if the blob already has a clean verdict (dedup) |
| `webhook-deliver` | audit_log INSERT (pg NOTIFY) | Resolve subscriptions, decrypt secret, HMAC-sign, POST; record `webhook_deliveries`; retry w/ backoff |
| `transform-evict` | Daily cron | DELETE `transform_cache` rows past TTL (`last_accessed_at`); delete their transform blobs from S3 |
| `blob-sweep` | Hourly cron | Find `storage_blobs` WHERE `ref_count=0 AND status='active'`; set `status='orphaned'` then `purged` and delete the S3 object (grace period optional) |
| `purge-files` | Daily cron | Hard-delete `files` WHERE status='soft_deleted' AND deleted_at < now()-retention (DELETE fires `decrement_blob_refcount`, feeding `blob-sweep`) |
| `purge-accounts` | Daily cron | Hard-delete `users` WHERE status='soft_deleted' AND purge_scheduled_at < now() |
| `export-gen` | data_export_requests INSERT | Build ZIP (account JSON + file metadata JSON + audit JSON + all blob bytes); upload ZIP; set `export_s3_key`, status='ready', expires_at. Serve via on-demand ≤5-min presigned URL |
| `audit-checkpoint` | Cron (~5 min) | Batch new `audit_log` rows, hash, anchor externally, INSERT `external_audit_checkpoints` (§9.5) |
| `partition-maintenance` | Monthly cron | Pre-create next month's `audit_log_YYYY_MM` and `share_link_accesses_YYYY_MM` partitions (or use pg_partman); detach/archive old ones |
| `stripe-events-cleanup` | Daily cron | DELETE processed `stripe_webhook_events` older than 90 days |

---

## 18. Error Response Format

All errors return `application/json`:
```json
{
  "error": {
    "code": "QUOTA_EXCEEDED",
    "message": "Upload would exceed your storage quota. Available: 1.2 GB, file: 2.1 GB.",
    "details": { "available_bytes": 1288490188, "file_bytes": 2254857830 }
  }
}
```

### Error codes
| Code | HTTP | Description |
|---|---|---|
| `INVALID_CREDENTIALS` | 401 | Wrong email or password |
| `MFA_REQUIRED` | 202 | Login requires MFA step |
| `MFA_INVALID` | 401 | Wrong TOTP code or backup code |
| `TOKEN_EXPIRED` | 401 | JWT or download token expired |
| `TOKEN_CONSUMED` | 404 | One-time token already used |
| `ACCOUNT_SUSPENDED` | 403 | Account suspended by admin |
| `ACCOUNT_PURGED` | 410 | Account past purge window; cannot reactivate |
| `RECOVERY_TOKEN_INVALID` | 400 | Reactivation recovery token wrong/expired |
| `EMAIL_TAKEN` | 409 | Email held by an active account (deleted accounts free their email) |
| `EMAIL_UNVERIFIED` | 403 | Email not yet verified |
| `QUOTA_EXCEEDED` | 422 | Upload/restore would exceed quota (DB raises SQLSTATE `P0001` from the atomic counter update) |
| `FILE_NOT_FOUND` | 404 | File does not exist or not accessible under RLS |
| `FILE_INFECTED` | 403 | File flagged by malware scan |
| `FILE_SCAN_PENDING` | 202 | File scan not yet complete (scan_status not in clean/skipped) |
| `LINK_EXPIRED` | 410 | Shareable link past expiry |
| `LINK_MAXED` | 410 | Shareable link hit max_uses (counted from access log) |
| `LINK_REVOKED` | 410 | Shareable link revoked |
| `WRONG_PASSWORD` | 401 | Shareable link / gallery password incorrect |
| `FORBIDDEN` | 403 | Authenticated but not authorized |
| `ADMIN_REQUIRED` | 403 | Admin role required (`require_admin` raised `insufficient_privilege`) |
| `SELF_ROLE_CHANGE` | 409 | Admin cannot change their own role |
| `PAYMENT_FAILED` | 402 | Stripe payment not completed |
| `REFUND_EXCEEDS_PAYMENT` | 422 | Cumulative refunds would exceed the original payment |
| `INVALID_SCOPE` | 403 | API key lacks required scope |
| `IP_NOT_ALLOWED` | 403 | Request IP not in the key's `api_key_allowed_ips` |
| `RATE_LIMITED` | 429 | Too many requests |
| `UPLOAD_EXPIRED` | 410 | Presigned upload URL / upload job expired |
| `HASH_MISMATCH` | 422 | Uploaded bytes don't match the declared `content_sha256` |
| `VALIDATION_ERROR` | 400 | Request body failed schema validation |
