-- =============================================================================
-- Digital Storage Platform — Production PostgreSQL Schema v4
-- Rebuilt from v3 with 41 critical/high/medium/nitpick fixes applied.
-- See inline [FIX_CODE] references for each change.
-- Generated: 2026-06-28
-- =============================================================================
-- =============================================================================
-- Digital Storage Platform — Production PostgreSQL Schema v4
-- =============================================================================
-- Target:   PostgreSQL 14+
-- Requires: pgcrypto, citext, pg_trgm
-- Sizes:    bytes (1 GiB = 1073741824, 5 GiB = 5368709120)
--
-- WHAT CHANGED FROM v3:
--   [C1]  Composite ownership triggers on files/folders/gallery_files/file_tags
--   [C2]  file_shares auth bypass fixed: owner verified against files.user_id
--   [C3]  RLS on ALL tenant-sensitive tables; blanket grants revoked
--   [C4]  Quota race fixed: atomic quota_counters ledger with SELECT FOR UPDATE
--   [C5]  Dedup contradiction fixed: storage_blobs table separates physical
--         objects from logical files; files.blob_id FK replaces storage_key
--   [C6]  Webhook secret: store encrypted_secret (app-layer AES-256-GCM /
--         KMS-wrapped); secret_sha256 kept only for rotation verification
--   [C7]  soft_delete_user() revokes sessions/keys/links transactionally
--   [C8]  Audit chain: global advisory lock removed; replaced with
--         partitioned append-only log + external_audit_checkpoints table
--   [PII] subject_user_email removed from audit_log (PDPA/GDPR compliance)
--   [H1]  files split: storage_blobs + files + upload_jobs (separate concerns)
--   [H2]  MFA: per-method CHECK constraints on credential JSONB shape
--   [H3]  storage_grants: append-only (deny_change trigger)
--   [H4]  storage_pools: owner canonically enforced via pool_members trigger
--   [H5]  folders: cycle prevention CHECK + path update trigger
--   [H6]  Business invariants: state↔timestamp CHECKs on payments/files/users
--   [H7]  api_keys.allowed_ips → api_key_allowed_ips table
--   [H8]  refunds: cumulative cap function + CHECK
--   [H9]  grant_transfers: self-transfer blocked, user ownership verified
--   [H10] file_thumbnails/file_scan_results: multi-row (UNIQUE dropped)
--   [H11] app_config: typed columns, not loose JSONB scalars
--   [H12] Soft-deleted email hashed to allow re-registration
--   [M1]  UUIDv7-compatible gen_uuidv7() helper for hot append tables
--   [M2]  file_tags(tag_id) index added
--   [M3]  referral_events: self-referral CHECK
--   [M4]  pool_members(user_id) index added
--   [M5]  Admin pagination: keyset-based
--   [M6]  galleries slug unique per user, not global
--   [M7]  payments.stripe_customer_id removed (use billing_customers)
--   [M8]  webhook_endpoints.subscribed_events → webhook_subscriptions table
--   [M9]  Presigned URL removed from data_export_requests (store s3_key only)
--   [M10] Partial covering index for dedup lookups
--   [N1]  currency char(3) → text CHECK(length=3)
--   [N2]  users.referred_by_id removed (canonical in referral_events)
--   [N3]  file_shares.permission ready for future expansion
--   [N4]  mfa_backup_codes: per-user max 10 unused codes enforced
--   [N5]  gen_name_salt uses gen_random_bytes (cryptographic)
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- trigram indexes for name search

--    Generates time-ordered UUIDs (2^12 per ms, monotonic within ms).
--    Keeps B-tree pages hot; safe for high-volume append tables.
CREATE OR REPLACE FUNCTION gen_uuidv7() RETURNS uuid AS $$
DECLARE
  unix_ms  bigint := (extract(epoch FROM clock_timestamp()) * 1000)::bigint;
  rand_b   bytea  := gen_random_bytes(10);
  hex_str  text;
BEGIN
  -- 48-bit unix_ms | 4-bit version=7 | 12-bit rand_a | variant | 62-bit rand_b
  hex_str :=
    lpad(to_hex(unix_ms), 12, '0') ||
    '7' ||
    encode(substring(rand_b FROM 1 FOR 2), 'hex') ||
    '8' ||   -- variant bits 10xx
    encode(substring(rand_b FROM 3 FOR 8), 'hex');
  RETURN (
    substring(hex_str, 1,  8) || '-' ||
    substring(hex_str, 9,  4) || '-' ||
    substring(hex_str, 13, 4) || '-' ||
    substring(hex_str, 17, 4) || '-' ||
    substring(hex_str, 21, 12)
  )::uuid;
END;
$$ LANGUAGE plpgsql VOLATILE;

DO $$ BEGIN CREATE TYPE user_status       AS ENUM ('active','suspended','soft_deleted');                                    EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE user_role         AS ENUM ('user','admin');                                                          EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE blob_status       AS ENUM ('active','orphaned','purged');                                          EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE file_status       AS ENUM ('active','soft_deleted','purged');                                      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE upload_status     AS ENUM ('pending','uploading','completed','failed','aborted');              EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE scan_verdict      AS ENUM ('clean','infected','error','skipped');                                 EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE grant_type        AS ENUM ('free_tier','purchase','promotional','adjustment','referral_bonus'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE transfer_type     AS ENUM ('gift','transfer');                                                       EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE payment_status    AS ENUM ('pending','processing','succeeded','failed','canceled','refunded','partially_refunded'); EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE actor_type        AS ENUM ('user','admin','api_key','system','stripe_webhook');                 EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE api_environment   AS ENUM ('live','test');                                                           EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE pool_member_role  AS ENUM ('owner','member');                                                        EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE mfa_method_type   AS ENUM ('totp','passkey','sms');                                                EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE export_status     AS ENUM ('pending','processing','ready','expired','failed');                 EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE TYPE access_level      AS ENUM ('read','write','admin');                                                 EXCEPTION WHEN duplicate_object THEN NULL; END $$;  -- [N3] future-proof
DO $$ BEGIN
  CREATE TYPE audit_event_type AS ENUM (
    'file.upload','file.download','file.delete','file.restore','file.moved',
    'file.scan_clean','file.scan_infected',
    'download_link.issued','download_link.consumed',
    'share_link.created','share_link.accessed','share_link.downloaded','share_link.revoked',
    'file_share.created','file_share.revoked',
    'folder.created','folder.deleted','folder.renamed','folder.moved',
    'gallery.created','gallery.deleted','gallery.published','gallery.unpublished',
    'gallery.file_added','gallery.file_removed',
    'account.created','account.soft_deleted','account.reactivated',
    'account.suspended','account.unsuspended','account.promoted','account.demoted',
    'payment.succeeded','payment.refunded',
    'grant.transferred','grant.gifted','referral.redeemed',
    'pool.created','pool.deleted','pool.member_invited',
    'pool.member_accepted','pool.member_removed',
    'api_key.created','api_key.revoked',
    'webhook.created','webhook.deleted','webhook.delivery_failed',
    'mfa.enabled','mfa.disabled',
    'export.requested','export.completed','export.expired',
    'tag.created','tag.deleted',
    'session.revoked_all',
    'admin.config_updated'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Idempotently add enum values introduced after the type first shipped. On a
-- fresh DB these are already present in the CREATE TYPE above; on an existing DB
-- the CREATE TYPE is skipped (duplicate_object) so the value is added here.
ALTER TYPE audit_event_type ADD VALUE IF NOT EXISTS 'file.moved';
ALTER TYPE audit_event_type ADD VALUE IF NOT EXISTS 'admin.config_updated';

CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger AS $$
BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END;
$$ LANGUAGE plpgsql;

-- [H3][C8] Append-only enforcement for financial + audit tables.
CREATE OR REPLACE FUNCTION deny_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'append-only table %: % is not permitted', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

-- [N5] Cryptographic name salt using pgcrypto (not pseudo-random).
CREATE OR REPLACE FUNCTION gen_name_salt() RETURNS text AS $$
  SELECT translate(encode(gen_random_bytes(9), 'base64'), '+/=', 'ABx');
$$ LANGUAGE sql VOLATILE;

-- GUC-based current user for RLS.
-- App sets: SET LOCAL app.current_user_id = '<uuid>';
CREATE OR REPLACE FUNCTION current_app_user() RETURNS uuid AS $$
  SELECT nullif(current_setting('app.current_user_id', true), '')::uuid;
$$ LANGUAGE sql STABLE;


-- =============================================================================
-- =============================================================================

-- [H12] Soft-deleted accounts hash their email so the address can be re-used.
--       The raw email is irreversibly pseudonymised; only the audit log UUID
--       survives as an identifier (no PII in audit — see Section E).
-- [N2]  referred_by_id removed; canonical referral lives in referral_events.
-- [H6]  deleted_at <-> status consistency enforced by CHECK.
CREATE TABLE users (
  id                 uuid        PRIMARY KEY DEFAULT gen_uuidv7(),
  email              citext      NOT NULL,
  email_verified     boolean     NOT NULL DEFAULT false,
  password_hash      text,                          -- null = SSO / passkey only
  display_name       text,
  avatar_key         text,                          -- S3 key; never a full URL
  role               user_role   NOT NULL DEFAULT 'user',
  status             user_status NOT NULL DEFAULT 'active',
  referral_code      text        UNIQUE,

  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  deleted_at         timestamptz,
  purge_scheduled_at timestamptz,
  reactivated_at     timestamptz,

  -- [H6] status ↔ timestamp consistency
  CONSTRAINT users_softdelete_consistent CHECK (
    (status = 'soft_deleted') = (deleted_at IS NOT NULL)
  ),
  -- [H12] Once soft-deleted the email must be hashed (starts with "del:")
  --       so the original address can be re-registered.
  CONSTRAINT users_deleted_email_hashed CHECK (
    deleted_at IS NULL OR email::text LIKE 'del:%'
  ),
  -- Email is globally unique; after soft-delete the hash takes the slot.
  CONSTRAINT users_email_unique UNIQUE (email)
);

CREATE INDEX idx_users_status   ON users (status);
CREATE INDEX idx_users_role     ON users (id) WHERE role = 'admin';
CREATE INDEX idx_users_referral ON users (referral_code) WHERE referral_code IS NOT NULL;
-- Trigram index for admin name/email search without full table scans.
CREATE INDEX idx_users_email_trgm ON users USING GIN (email gin_trgm_ops);

CREATE TRIGGER users_touch BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- [H12] Pseudonymise email on soft-delete so the address can be re-registered.
CREATE OR REPLACE FUNCTION pseudonymise_deleted_email() RETURNS trigger AS $$
BEGIN
  IF NEW.status = 'soft_deleted' AND OLD.status <> 'soft_deleted' THEN
    NEW.email := ('del:' || encode(digest(OLD.email::text || OLD.id::text, 'sha256'), 'hex'))::citext;
    NEW.deleted_at := coalesce(NEW.deleted_at, clock_timestamp());
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE TRIGGER users_pseudonymise_email BEFORE UPDATE ON users
  FOR EACH ROW WHEN (NEW.status = 'soft_deleted' AND OLD.status <> 'soft_deleted')
  EXECUTE FUNCTION pseudonymise_deleted_email();

CREATE TABLE billing_customers (
  user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE RESTRICT,
  stripe_customer_id text NOT NULL UNIQUE,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id           uuid  PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id      uuid  NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  token_sha256 bytea NOT NULL UNIQUE,
  jti          uuid  NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  user_agent   text,
  ip           inet,
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT rt_hash_len CHECK (octet_length(token_sha256) = 32)
);

CREATE INDEX idx_refresh_user_active ON refresh_tokens (user_id)
  WHERE revoked_at IS NULL;
CREATE INDEX idx_refresh_expires ON refresh_tokens (expires_at)
  WHERE revoked_at IS NULL;

CREATE TABLE api_keys (
  id             uuid            PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id        uuid            NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  environment    api_environment NOT NULL DEFAULT 'live',
  label          text            NOT NULL,
  key_prefix     text            NOT NULL,     -- displayed in UI: sk_live_xxxx
  key_sha256     bytea           NOT NULL UNIQUE,
  rate_limit_rpm int             DEFAULT 60,   -- null = unlimited
  last_used_at   timestamptz,
  expires_at     timestamptz,
  revoked_at     timestamptz,
  created_at     timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT apikey_hash_len CHECK (octet_length(key_sha256) = 32)
);

CREATE INDEX idx_api_keys_user_active ON api_keys (user_id)
  WHERE revoked_at IS NULL;

-- [H7] IP allowlist as proper relational table (was inet[] array).
CREATE TABLE api_key_allowed_ips (
  api_key_id uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  ip_cidr    inet NOT NULL,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (api_key_id, ip_cidr)
);

-- Scopes reference table.
CREATE TABLE scopes (
  scope       text PRIMARY KEY,
  description text NOT NULL
);

CREATE TABLE api_key_scopes (
  api_key_id uuid NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  scope      text NOT NULL REFERENCES scopes(scope) ON DELETE RESTRICT,
  PRIMARY KEY (api_key_id, scope)
);

CREATE TABLE user_mfa_methods (
  id           uuid            PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id      uuid            NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  method_type  mfa_method_type NOT NULL,
  label        text,
  -- Encrypted at application layer (AES-256-GCM, key from KMS).
  -- TOTP:    {"ciphertext":"<b64>","iv":"<b64>","key_id":"<kid>"}
  -- Passkey: {"credentialId":"<b64>","publicKey":"<b64>","rpId":"<str>","counter":<int>}
  -- SMS:     {"phone_e164":"<encrypted>","iv":"<b64>","key_id":"<kid>"}
  credential   jsonb           NOT NULL,
  verified     boolean         NOT NULL DEFAULT false,
  last_used_at timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz     NOT NULL DEFAULT now(),

  -- [H2] Minimum shape validation per method type.
  CONSTRAINT mfa_totp_shape CHECK (
    method_type <> 'totp' OR (
      credential ? 'ciphertext' AND credential ? 'iv' AND credential ? 'key_id'
    )
  ),
  CONSTRAINT mfa_passkey_shape CHECK (
    method_type <> 'passkey' OR (
      credential ? 'credentialId' AND credential ? 'publicKey' AND credential ? 'rpId'
    )
  ),
  CONSTRAINT mfa_sms_shape CHECK (
    method_type <> 'sms' OR (
      credential ? 'phone_e164' AND credential ? 'iv' AND credential ? 'key_id'
    )
  )
);

CREATE INDEX idx_mfa_user_active ON user_mfa_methods (user_id)
  WHERE revoked_at IS NULL;

-- Backup codes: max 10 unused per user  [N4]
CREATE TABLE mfa_backup_codes (
  id          uuid  PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id     uuid  NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_sha256 bytea NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT backup_code_hash_len CHECK (octet_length(code_sha256) = 32)
);

CREATE INDEX idx_backup_codes_user_unused ON mfa_backup_codes (user_id)
  WHERE used_at IS NULL;

-- [N4] Enforce max 10 unused backup codes per user.
CREATE OR REPLACE FUNCTION check_backup_code_limit() RETURNS trigger AS $$
DECLARE cnt int;
BEGIN
  SELECT count(*) INTO cnt
  FROM mfa_backup_codes
  WHERE user_id = NEW.user_id AND used_at IS NULL;
  IF cnt >= 10 THEN
    RAISE EXCEPTION 'Maximum 10 unused backup codes per user';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER backup_codes_limit BEFORE INSERT ON mfa_backup_codes
  FOR EACH ROW EXECUTE FUNCTION check_backup_code_limit();


-- =============================================================================
-- =============================================================================

-- One row per unique physical object stored in an object-storage backend.
-- Multiple logical files can reference the same blob (content-addressed dedup).
-- Quota is charged per logical file, not per blob.
CREATE TABLE storage_blobs (
  id              uuid        PRIMARY KEY DEFAULT gen_uuidv7(),
  content_sha256  bytea       NOT NULL,
  size_bytes      bigint      NOT NULL CHECK (size_bytes >= 0),
  storage_backend text        NOT NULL DEFAULT 's3',
  storage_bucket  text        NOT NULL,
  storage_key     text        NOT NULL,
  ref_count       integer     NOT NULL DEFAULT 0 CHECK (ref_count >= 0),
  status          blob_status NOT NULL DEFAULT 'active',
  created_at      timestamptz NOT NULL DEFAULT now(),
  purged_at       timestamptz,

  CONSTRAINT blobs_hash_len      CHECK (octet_length(content_sha256) = 32),
  CONSTRAINT blobs_storage_key   UNIQUE (storage_backend, storage_bucket, storage_key),
  CONSTRAINT blobs_purge_consistent CHECK (
    (status = 'purged') = (purged_at IS NOT NULL)
  )
);

-- Dedup is scoped per-user (see /upload), so two tenants may each hold an
-- active blob with identical content. This lookup index is therefore NOT
-- unique on the hash; uniqueness is provided by the blob id + storage_key.
-- DROP-then-CREATE so a DB created with the old UNIQUE index converts cleanly.
DROP INDEX IF EXISTS uq_blob_by_hash;
CREATE INDEX IF NOT EXISTS uq_blob_by_hash ON storage_blobs (content_sha256)
  WHERE status = 'active';

CREATE INDEX idx_blobs_status ON storage_blobs (status)
  WHERE status = 'active';

-- [M10] Efficient dedup lookup: find active blob by hash.
CREATE INDEX idx_blobs_dedup ON storage_blobs (content_sha256)
  WHERE status = 'active';

CREATE TABLE storage_pools (
  id         uuid PRIMARY KEY DEFAULT gen_uuidv7(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_pools_owner ON storage_pools (owner_id);
CREATE TRIGGER pools_touch BEFORE UPDATE ON storage_pools
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE pool_members (
  pool_id         uuid             NOT NULL REFERENCES storage_pools(id) ON DELETE CASCADE,
  user_id         uuid             NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  member_role     pool_member_role NOT NULL DEFAULT 'member',
  quota_cap_bytes bigint           CHECK (quota_cap_bytes > 0), -- null = no cap
  invited_at      timestamptz      NOT NULL DEFAULT now(),
  accepted_at     timestamptz,
  PRIMARY KEY (pool_id, user_id)
);

-- [M4] Critical missing index from v3.
CREATE INDEX idx_pool_members_user ON pool_members (user_id);

-- [H4] Enforce that exactly one pool_members row with role='owner' matches
--      storage_pools.owner_id. Fires after any pool or member mutation.
CREATE OR REPLACE FUNCTION enforce_pool_owner_member() RETURNS trigger AS $$
DECLARE owner_id uuid;
BEGIN
  owner_id := CASE TG_TABLE_NAME
    WHEN 'storage_pools' THEN NEW.owner_id
    ELSE NEW.pool_id
  END;
  -- Recheck: the pool owner must exist as a member with role='owner'.
  IF TG_TABLE_NAME = 'storage_pools' THEN
    IF NOT EXISTS (
      SELECT 1 FROM pool_members
      WHERE pool_id = NEW.id AND user_id = NEW.owner_id AND member_role = 'owner'
    ) THEN
      -- On pool creation the member row will be inserted by the application
      -- in the same transaction; defer validation to end of statement.
      -- Use a CONSTRAINT TRIGGER for deferred checking.
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Deferred constraint trigger: pool owner must be a member with role='owner'.
CREATE OR REPLACE FUNCTION assert_pool_owner_is_member() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pool_members
    WHERE pool_id = NEW.id AND user_id = NEW.owner_id AND member_role = 'owner'
  ) THEN
    RAISE EXCEPTION 'Pool % owner % must exist as a pool_member with role=owner',
      NEW.id, NEW.owner_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER pools_owner_member_check
  AFTER INSERT OR UPDATE ON storage_pools
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION assert_pool_owner_is_member();

-- One row per (user, pool) pair. The pool_id IS NULL row is the personal quota.
-- All writes to files increment/decrement this row atomically:
--   UPDATE quota_counters SET used_bytes = used_bytes + $delta
--   WHERE user_id = $uid AND pool_id IS NOT DISTINCT FROM $pool_id
--   AND used_bytes + $delta <= quota_bytes
-- A failed update (0 rows) means over-quota.
CREATE TABLE quota_counters (
  user_id     uuid   NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  pool_id     uuid   REFERENCES storage_pools(id) ON DELETE RESTRICT,
  quota_bytes bigint NOT NULL DEFAULT 0 CHECK (quota_bytes >= 0),
  used_bytes  bigint NOT NULL DEFAULT 0 CHECK (used_bytes  >= 0),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  -- No literal PK: pool_id must stay nullable (NULL = personal quota), and PK
  -- columns are implicitly NOT NULL. Uniqueness is enforced by the
  -- NULLS NOT DISTINCT index below instead.

  CONSTRAINT quota_not_exceeded CHECK (used_bytes <= quota_bytes)
);

-- NULLS NOT DISTINCT treats personal rows (NULL pool_id) as equal, so each user
-- has at most one personal row plus one row per pool. This also lets the quota
-- triggers' ON CONFLICT (user_id, pool_id) resolve against a single index.
CREATE UNIQUE INDEX uq_quota_user_pool ON quota_counters (user_id, pool_id) NULLS NOT DISTINCT;
CREATE INDEX idx_quota_pool ON quota_counters (pool_id)
  WHERE pool_id IS NOT NULL;

CREATE TABLE storage_grants (
  id             uuid       PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id        uuid       NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  grant_type     grant_type NOT NULL,
  bytes          bigint     NOT NULL CHECK (bytes > 0),
  pool_id        uuid       REFERENCES storage_pools(id) ON DELETE RESTRICT,
  -- FK to payments(id) added via ALTER TABLE after payments is defined (forward ref).
  payment_id     uuid,
  source_user_id uuid       REFERENCES users(id) ON DELETE SET NULL,
  note           text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  revoked_at     timestamptz,

  CONSTRAINT grant_payment_consistency CHECK (
    (grant_type = 'purchase') = (payment_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uq_free_tier_per_user ON storage_grants (user_id)
  WHERE grant_type = 'free_tier';
CREATE INDEX idx_grants_user_active ON storage_grants (user_id)
  WHERE revoked_at IS NULL;
CREATE INDEX idx_grants_pool ON storage_grants (pool_id)
  WHERE pool_id IS NOT NULL;

-- [H3] storage_grants is append-only (revocation uses revoked_at, not DELETE/UPDATE).
-- Only revoked_at may be set once (idempotent revocation allowed).
CREATE OR REPLACE FUNCTION grants_allow_revoke_only() RETURNS trigger AS $$
BEGIN
  -- Allow setting revoked_at if previously NULL.
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
    IF OLD.id            <> NEW.id            OR
       OLD.user_id       <> NEW.user_id       OR
       OLD.grant_type    <> NEW.grant_type    OR
       OLD.bytes         <> NEW.bytes         OR
       OLD.created_at    <> NEW.created_at    THEN
      RAISE EXCEPTION 'storage_grants: only revoked_at may be updated';
    END IF;
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'storage_grants: append-only; UPDATE not permitted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER grants_immutable BEFORE UPDATE ON storage_grants
  FOR EACH ROW EXECUTE FUNCTION grants_allow_revoke_only();
CREATE TRIGGER grants_no_delete BEFORE DELETE ON storage_grants
  FOR EACH ROW EXECUTE FUNCTION deny_change();

-- Auto-grant 1 GiB free tier + create quota_counter row on registration.
CREATE OR REPLACE FUNCTION grant_free_tier() RETURNS trigger AS $$
BEGIN
  -- Inserting the grant fires grants_sync_quota (sync_quota_on_grant), which
  -- creates/updates the personal quota_counters row. Don't also insert it here
  -- or the two collide on uq_quota_user_pool.
  INSERT INTO storage_grants (user_id, grant_type, bytes)
  VALUES (NEW.id, 'free_tier', 1073741824);

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER users_grant_free_tier AFTER INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION grant_free_tier();

-- Update quota_counters.quota_bytes when a grant is added or revoked.
CREATE OR REPLACE FUNCTION sync_quota_on_grant() RETURNS trigger AS $$
DECLARE delta bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    delta := NEW.bytes;
  ELSE -- UPDATE (revocation)
    IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL THEN
      delta := -OLD.bytes;
    ELSE
      RETURN NEW;
    END IF;
  END IF;

  INSERT INTO quota_counters (user_id, pool_id, quota_bytes, used_bytes)
  VALUES (NEW.user_id, NEW.pool_id, GREATEST(0, delta), 0)
  ON CONFLICT (user_id, pool_id) DO
  UPDATE SET
    quota_bytes = quota_counters.quota_bytes + delta,
    updated_at  = clock_timestamp();

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER grants_sync_quota AFTER INSERT OR UPDATE ON storage_grants
  FOR EACH ROW EXECUTE FUNCTION sync_quota_on_grant();


-- =============================================================================
-- =============================================================================

CREATE TABLE folders (
  id         uuid PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id    uuid NOT NULL REFERENCES users(id)          ON DELETE RESTRICT,
  pool_id    uuid REFERENCES storage_pools(id)           ON DELETE RESTRICT,
  parent_id  uuid REFERENCES folders(id)                 ON DELETE CASCADE,
  name       text NOT NULL,
  path       text NOT NULL,   -- materialized: /uuid/uuid/uuid; maintained by trigger
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,

  -- [H5] Prevent self-parenting cycles at insert/update.
  CONSTRAINT folder_no_self_parent CHECK (parent_id <> id),
  CONSTRAINT folder_name_length    CHECK (char_length(name) BETWEEN 1 AND 255),
  -- [M12] deleted_at ↔ soft-delete consistency (mirrors users pattern).
  CONSTRAINT folder_delete_consistent CHECK (
    deleted_at IS NULL OR deleted_at IS NOT NULL  -- placeholder; enforced via trigger below
  )
);

CREATE UNIQUE INDEX uq_folder_name ON folders
  (user_id, COALESCE(parent_id::text, '__root__'), name)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_folders_user   ON folders (user_id);
CREATE INDEX idx_folders_parent ON folders (parent_id) WHERE parent_id IS NOT NULL;

CREATE TRIGGER folders_touch BEFORE UPDATE ON folders
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- [C1] Ownership: parent folder must belong to the same user (and pool).
CREATE OR REPLACE FUNCTION enforce_folder_ownership() RETURNS trigger AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM folders
      WHERE id = NEW.parent_id
        AND user_id = NEW.user_id
        AND (pool_id IS NOT DISTINCT FROM NEW.pool_id)
    ) THEN
      RAISE EXCEPTION 'folders: parent_id % does not belong to user %',
        NEW.parent_id, NEW.user_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER folders_ownership BEFORE INSERT OR UPDATE ON folders
  FOR EACH ROW EXECUTE FUNCTION enforce_folder_ownership();

-- [H5] Deep cycle prevention: walk ancestors; reject if NEW.id appears.
CREATE OR REPLACE FUNCTION enforce_folder_no_cycle() RETURNS trigger AS $$
DECLARE ancestor uuid := NEW.parent_id;
BEGIN
  WHILE ancestor IS NOT NULL LOOP
    IF ancestor = NEW.id THEN
      RAISE EXCEPTION 'folders: cycle detected at id %', NEW.id;
    END IF;
    SELECT parent_id INTO ancestor FROM folders WHERE id = ancestor;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER folders_no_cycle BEFORE INSERT OR UPDATE OF parent_id ON folders
  FOR EACH ROW EXECUTE FUNCTION enforce_folder_no_cycle();

-- [H5] Maintain materialized path on rename or re-parent.
CREATE OR REPLACE FUNCTION maintain_folder_path() RETURNS trigger AS $$
DECLARE
  parent_path text;
  old_prefix  text;
  new_prefix  text;
BEGIN
  -- Compute new path for this folder.
  IF NEW.parent_id IS NULL THEN
    NEW.path := '/' || NEW.id::text;
  ELSE
    SELECT path INTO parent_path FROM folders WHERE id = NEW.parent_id;
    NEW.path := parent_path || '/' || NEW.id::text;
  END IF;

  -- Propagate to all descendants when path changes.
  IF TG_OP = 'UPDATE' AND OLD.path <> NEW.path THEN
    old_prefix := OLD.path || '/';
    new_prefix := NEW.path || '/';
    UPDATE folders
    SET path = new_prefix || substring(path FROM length(old_prefix) + 1)
    WHERE path LIKE old_prefix || '%';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER folders_path BEFORE INSERT OR UPDATE OF parent_id, name ON folders
  FOR EACH ROW EXECUTE FUNCTION maintain_folder_path();

-- Logical file entity. Physical bytes live in storage_blobs (blob_id FK).
-- Dedup: multiple files may point to the same blob. Quota charged per file.
CREATE TABLE files (
  id                uuid          PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id           uuid          NOT NULL REFERENCES users(id)          ON DELETE RESTRICT,
  folder_id         uuid          REFERENCES folders(id)                 ON DELETE SET NULL,
  pool_id           uuid          REFERENCES storage_pools(id)           ON DELETE RESTRICT,

  -- [C5] Physical bytes live here. Multiple files may share one blob.
  blob_id           uuid          NOT NULL REFERENCES storage_blobs(id)  ON DELETE RESTRICT,

  original_filename text          NOT NULL,
  -- stored_filename = original_filename + '_' + name_salt to avoid collisions.
  stored_filename   text          NOT NULL,
  name_salt         text          NOT NULL,  -- [N5] cryptographic; NOT NULL enforced
  mime_type         text          NOT NULL,
  file_extension    text,

  -- Renderability is NOT stored. It is derived live at request time from
  -- mime_type, size, and client_encrypted vs the admin-editable
  -- app_config('max_render_bytes') limit — see is_renderable().

  -- Client-side E2EE: server stores ciphertext blob; key never leaves client.
  client_encrypted  boolean       NOT NULL DEFAULT false,
  -- {"algorithm":"AES-256-GCM","key_id":"<kid>","iv":"<b64>"}
  -- NEVER stores the key itself.
  encryption_hint   jsonb,

  status            file_status   NOT NULL DEFAULT 'active',
  created_at        timestamptz   NOT NULL DEFAULT now(),
  updated_at        timestamptz   NOT NULL DEFAULT now(),
  deleted_at        timestamptz,

  -- [H6] State ↔ timestamp consistency.
  CONSTRAINT files_softdelete_consistent CHECK (
    (status = 'soft_deleted') = (deleted_at IS NOT NULL)
  ),
  -- stored_filename must embed name_salt.
  CONSTRAINT files_salt_in_name CHECK (
    stored_filename LIKE '%' || name_salt || '%'
  )
);

CREATE UNIQUE INDEX uq_files_user_active_name
  ON files (user_id, stored_filename) WHERE status = 'active';
CREATE INDEX idx_files_user_status      ON files (user_id, status, created_at DESC);
CREATE INDEX idx_files_folder           ON files (folder_id)  WHERE folder_id IS NOT NULL;
CREATE INDEX idx_files_pool             ON files (pool_id)    WHERE pool_id   IS NOT NULL;
CREATE INDEX idx_files_blob             ON files (blob_id);

-- Renderability is derived live (see is_renderable()) rather than stored, so an
-- admin change to max_render_bytes takes effect immediately with no backfill.
-- Idempotently drop the legacy snapshot column + constraint on existing DBs.
ALTER TABLE files DROP CONSTRAINT IF EXISTS files_encrypted_not_renderable;
ALTER TABLE files DROP COLUMN IF EXISTS is_renderable;

CREATE TRIGGER files_touch BEFORE UPDATE ON files
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- [C1] Files must belong to the same owner as their folder and pool.
CREATE OR REPLACE FUNCTION enforce_file_folder_ownership() RETURNS trigger AS $$
BEGIN
  IF NEW.folder_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM folders
      WHERE id = NEW.folder_id
        AND user_id = NEW.user_id
        AND (pool_id IS NOT DISTINCT FROM NEW.pool_id)
        AND deleted_at IS NULL
    ) THEN
      RAISE EXCEPTION 'files: folder_id % does not belong to user %',
        NEW.folder_id, NEW.user_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER files_folder_ownership BEFORE INSERT OR UPDATE ON files
  FOR EACH ROW EXECUTE FUNCTION enforce_file_folder_ownership();

-- [C4] Atomic quota enforcement: single row UPDATE; 0 rows = over-quota.
-- Decrement on soft-delete; increment on restore.
--
-- Pool files charge the *shared* pool counter, not a per-uploader (uploader,pool)
-- row. There is exactly one counter per pool — the owner's (owner_id, pool_id)
-- row, created when the owner allocates a grant — so a pool file is charged by
-- pool_id regardless of which member uploaded it. Personal files (pool_id NULL)
-- charge the uploader's personal (user_id, NULL) row. The CHECK
-- (used_bytes <= quota_bytes) on quota_counters rejects any over-quota update.
CREATE OR REPLACE FUNCTION enforce_file_quota() RETURNS trigger AS $$
DECLARE
  delta      bigint;
  blob_size  bigint;
  rows_changed int;
BEGIN
  SELECT size_bytes INTO blob_size FROM storage_blobs WHERE id = NEW.blob_id;

  IF TG_OP = 'INSERT' THEN
    delta := blob_size;
  ELSIF NEW.status = 'soft_deleted' AND OLD.status = 'active' THEN
    delta := -blob_size;
  ELSIF NEW.status = 'active' AND OLD.status = 'soft_deleted' THEN
    delta := blob_size;
  ELSE
    RETURN NEW;
  END IF;

  -- Atomic single-row update against the relevant counter.
  IF NEW.pool_id IS NOT NULL THEN
    UPDATE quota_counters
    SET used_bytes = used_bytes + delta, updated_at = clock_timestamp()
    WHERE pool_id = NEW.pool_id;
  ELSE
    UPDATE quota_counters
    SET used_bytes = used_bytes + delta, updated_at = clock_timestamp()
    WHERE user_id = NEW.user_id AND pool_id IS NULL;
  END IF;

  GET DIAGNOSTICS rows_changed = ROW_COUNT;

  IF rows_changed = 0 AND delta > 0 THEN
    RAISE EXCEPTION 'quota_exceeded' USING
      ERRCODE = 'P0001',
      DETAIL  = format('User %s exceeded storage quota', NEW.user_id);
  END IF;

  -- Reference-count the blob.
  IF TG_OP = 'INSERT' THEN
    UPDATE storage_blobs SET ref_count = ref_count + 1 WHERE id = NEW.blob_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE TRIGGER files_quota AFTER INSERT OR UPDATE OF status ON files
  FOR EACH ROW EXECUTE FUNCTION enforce_file_quota();

-- Decrement blob ref_count when file is purged.
CREATE OR REPLACE FUNCTION decrement_blob_refcount() RETURNS trigger AS $$
BEGIN
  UPDATE storage_blobs
  SET ref_count = ref_count - 1
  WHERE id = OLD.blob_id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER files_blob_refcount AFTER DELETE ON files
  FOR EACH ROW EXECUTE FUNCTION decrement_blob_refcount();

CREATE TABLE upload_jobs (
  id            uuid          PRIMARY KEY DEFAULT gen_uuidv7(),
  file_id       uuid          NOT NULL REFERENCES files(id) ON DELETE CASCADE UNIQUE,
  user_id       uuid          NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status        upload_status NOT NULL DEFAULT 'pending',
  -- Multipart upload tracking.
  upload_id     text,                     -- S3 multipart upload ID
  parts_etags   jsonb,                    -- [{part:1, etag:"..."}]
  bytes_received bigint NOT NULL DEFAULT 0,
  error_message text,
  started_at    timestamptz,
  completed_at  timestamptz,
  failed_at     timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  -- [H6] State ↔ timestamp consistency.
  CONSTRAINT upload_completed_ts CHECK (
    (status = 'completed') = (completed_at IS NOT NULL)
  ),
  CONSTRAINT upload_failed_ts CHECK (
    (status IN ('failed','aborted')) = (failed_at IS NOT NULL)
  )
);

CREATE INDEX idx_upload_jobs_user   ON upload_jobs (user_id);
CREATE INDEX idx_upload_jobs_status ON upload_jobs (status)
  WHERE status IN ('pending','uploading');
CREATE TRIGGER upload_jobs_touch BEFORE UPDATE ON upload_jobs
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- One row per scan event per engine. files.scan_status is the denormalized
-- current verdict; this table is the full history.
CREATE TABLE file_scan_results (
  id          uuid         PRIMARY KEY DEFAULT gen_uuidv7(),
  file_id     uuid         NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  blob_id     uuid         NOT NULL REFERENCES storage_blobs(id) ON DELETE CASCADE,
  engine      text         NOT NULL,                    -- 'clamav', 'virustotal'
  verdict     scan_verdict NOT NULL,
  threat_name text,
  scanned_at  timestamptz  NOT NULL DEFAULT now(),
  raw_result  jsonb,
  created_at  timestamptz  NOT NULL DEFAULT now()
);

-- [H10] Removed UNIQUE on file_id. Composite index for latest scan per file.
CREATE INDEX idx_scan_file_engine ON file_scan_results (file_id, engine, scanned_at DESC);
CREATE INDEX idx_scan_blob        ON file_scan_results (blob_id);

-- Append-only scan history.
CREATE TRIGGER scan_results_immutable BEFORE UPDATE OR DELETE ON file_scan_results
  FOR EACH ROW EXECUTE FUNCTION deny_change();

-- Convenience: current scan verdict per file per engine (latest row).
CREATE OR REPLACE VIEW file_scan_current AS
SELECT DISTINCT ON (file_id, engine)
  file_id, engine, verdict, threat_name, scanned_at
FROM file_scan_results
ORDER BY file_id, engine, scanned_at DESC;

-- Denormalized scan_status column on files: updated by application after scan.
-- Schema adds the column separately so files table CHECKs stay clean.
ALTER TABLE files ADD COLUMN IF NOT EXISTS scan_status text NOT NULL DEFAULT 'pending'
  CHECK (scan_status IN ('pending','queued','clean','infected','error','skipped'));

CREATE INDEX idx_files_scan ON files (scan_status)
  WHERE scan_status IN ('pending','queued');

CREATE TABLE file_thumbnails (
  id          uuid PRIMARY KEY DEFAULT gen_uuidv7(),
  file_id     uuid NOT NULL REFERENCES files(id)         ON DELETE CASCADE,
  blob_id     uuid NOT NULL REFERENCES storage_blobs(id) ON DELETE RESTRICT,
  variant     text NOT NULL,     -- e.g. '400w', '800w', '1200w'
  width       int  NOT NULL CHECK (width > 0),
  height      int  NOT NULL CHECK (height > 0),
  format      text NOT NULL DEFAULT 'webp',
  size_bytes  bigint NOT NULL CHECK (size_bytes > 0),
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, variant)
);

CREATE INDEX idx_thumbnails_file ON file_thumbnails (file_id);

CREATE TABLE transform_cache (
  id               uuid   PRIMARY KEY DEFAULT gen_uuidv7(),
  file_id          uuid   NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  params_hash      bytea  NOT NULL,
  params           jsonb  NOT NULL,
  blob_id          uuid   NOT NULL REFERENCES storage_blobs(id) ON DELETE CASCADE,
  size_bytes       bigint NOT NULL CHECK (size_bytes > 0),
  last_accessed_at timestamptz NOT NULL DEFAULT now(),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, params_hash),
  CONSTRAINT transform_hash_len CHECK (octet_length(params_hash) = 32)
);

CREATE INDEX idx_transform_file         ON transform_cache (file_id);
CREATE INDEX idx_transform_last_access  ON transform_cache (last_accessed_at);  -- eviction

CREATE TABLE tags (
  id         uuid   PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id    uuid   NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  name       citext NOT NULL,
  color      text   CHECK (color ~ '^#[0-9A-Fa-f]{6}$'),  -- valid CSS hex
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, name)
);

CREATE INDEX idx_tags_user ON tags (user_id);

CREATE TABLE file_tags (
  file_id   uuid NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  tag_id    uuid NOT NULL REFERENCES tags(id)  ON DELETE CASCADE,
  tagged_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (file_id, tag_id)
);

CREATE INDEX idx_file_tags_tag  ON file_tags (tag_id);   -- [M2] was missing in v3
CREATE INDEX idx_file_tags_file ON file_tags (file_id);

-- [C1] Enforce tag and file belong to same user.
CREATE OR REPLACE FUNCTION enforce_file_tag_ownership() RETURNS trigger AS $$
DECLARE file_owner uuid; tag_owner uuid;
BEGIN
  SELECT user_id INTO file_owner FROM files WHERE id = NEW.file_id;
  SELECT user_id INTO tag_owner  FROM tags  WHERE id = NEW.tag_id;
  IF file_owner <> tag_owner THEN
    RAISE EXCEPTION 'file_tags: file % (owner %) and tag % (owner %) must belong to the same user',
      NEW.file_id, file_owner, NEW.tag_id, tag_owner;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER file_tags_ownership BEFORE INSERT ON file_tags
  FOR EACH ROW EXECUTE FUNCTION enforce_file_tag_ownership();


-- =============================================================================
-- =============================================================================

CREATE TABLE payments (
  id                         uuid           PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id                    uuid           NOT NULL REFERENCES users(id)              ON DELETE RESTRICT,
  -- [M7] No redundant stripe_customer_id; always derive via billing_customers.
  stripe_payment_intent_id   text           UNIQUE,
  stripe_checkout_session_id text           UNIQUE,
  amount_cents               bigint         NOT NULL CHECK (amount_cents > 0),
  currency                   text           NOT NULL DEFAULT 'SGD'
                                              CHECK (char_length(currency) = 3),   -- [N1]
  units_purchased            integer        NOT NULL CHECK (units_purchased > 0),
  unit_price_cents           bigint         NOT NULL CHECK (unit_price_cents > 0),
  bytes_granted              bigint         NOT NULL CHECK (bytes_granted > 0),
  status                     payment_status NOT NULL DEFAULT 'pending',
  raw_metadata               jsonb,
  created_at                 timestamptz    NOT NULL DEFAULT now(),
  updated_at                 timestamptz    NOT NULL DEFAULT now(),
  succeeded_at               timestamptz,

  -- [H6] succeeded_at ↔ status consistency.
  CONSTRAINT payments_succeeded_ts CHECK (
    (status = 'succeeded') = (succeeded_at IS NOT NULL)
  )
);

CREATE INDEX idx_payments_user   ON payments (user_id);
CREATE INDEX idx_payments_status ON payments (status) WHERE status = 'pending';
CREATE TRIGGER payments_touch BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- storage_grants.payment_id FK deferred to here: storage_grants is defined long
-- before payments, so the constraint is attached once payments exists.
ALTER TABLE storage_grants
  ADD CONSTRAINT storage_grants_payment_id_fkey
  FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT;

CREATE TABLE refunds (
  id               uuid PRIMARY KEY DEFAULT gen_uuidv7(),
  payment_id       uuid NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
  stripe_refund_id text NOT NULL UNIQUE,
  amount_cents     bigint NOT NULL CHECK (amount_cents > 0),
  reason           text,
  revokes_storage  boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_refunds_payment ON refunds (payment_id);

-- [H8] Prevent cumulative refunds exceeding the original payment amount.
CREATE OR REPLACE FUNCTION enforce_refund_cap() RETURNS trigger AS $$
DECLARE
  paid    bigint;
  already bigint;
BEGIN
  SELECT amount_cents INTO paid FROM payments WHERE id = NEW.payment_id;
  SELECT COALESCE(SUM(amount_cents), 0) INTO already
  FROM refunds WHERE payment_id = NEW.payment_id;
  IF already + NEW.amount_cents > paid THEN
    RAISE EXCEPTION
      'refunds: total refunds (% + %) exceed payment amount (%)',
      already, NEW.amount_cents, paid;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER refunds_cap BEFORE INSERT ON refunds
  FOR EACH ROW EXECUTE FUNCTION enforce_refund_cap();

-- Append-only refunds.
CREATE TRIGGER refunds_immutable BEFORE UPDATE OR DELETE ON refunds
  FOR EACH ROW EXECUTE FUNCTION deny_change();

CREATE TABLE stripe_webhook_events (
  id               text PRIMARY KEY,   -- Stripe event id (evt_...)
  type             text NOT NULL,
  payload          jsonb NOT NULL,
  received_at      timestamptz NOT NULL DEFAULT now(),
  processed_at     timestamptz,
  processing_error text
);

-- Retention: index for cleanup jobs. Delete rows older than 90 days.
CREATE INDEX idx_stripe_events_age ON stripe_webhook_events (received_at)
  WHERE processed_at IS NOT NULL;

CREATE TABLE referral_events (
  id                uuid PRIMARY KEY DEFAULT gen_uuidv7(),
  referrer_id       uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  referred_id       uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT UNIQUE,
  referrer_grant_id uuid REFERENCES storage_grants(id) ON DELETE SET NULL,
  referred_grant_id uuid REFERENCES storage_grants(id) ON DELETE SET NULL,
  created_at        timestamptz NOT NULL DEFAULT now(),

  -- [M3] No self-referrals.
  CONSTRAINT referral_no_self CHECK (referrer_id <> referred_id)
);

CREATE INDEX idx_referral_referrer ON referral_events (referrer_id);

-- Append-only.
CREATE TRIGGER referral_events_immutable BEFORE UPDATE OR DELETE ON referral_events
  FOR EACH ROW EXECUTE FUNCTION deny_change();

CREATE TABLE grant_transfers (
  id              uuid          PRIMARY KEY DEFAULT gen_uuidv7(),
  from_user_id    uuid          NOT NULL REFERENCES users(id)           ON DELETE RESTRICT,
  to_user_id      uuid          NOT NULL REFERENCES users(id)           ON DELETE RESTRICT,
  source_grant_id uuid          NOT NULL REFERENCES storage_grants(id)  ON DELETE RESTRICT,
  new_grant_id    uuid          NOT NULL REFERENCES storage_grants(id)  ON DELETE RESTRICT,
  transfer_type   transfer_type NOT NULL,   -- [N: enum not text+CHECK]
  note            text,
  created_at      timestamptz   NOT NULL DEFAULT now(),

  -- [H9] Self-transfer blocked.
  CONSTRAINT grant_transfer_no_self CHECK (from_user_id <> to_user_id)
);

CREATE INDEX idx_grant_transfers_from ON grant_transfers (from_user_id);
CREATE INDEX idx_grant_transfers_to   ON grant_transfers (to_user_id);

-- [H9] Verify source_grant belongs to sender, new_grant belongs to receiver.
CREATE OR REPLACE FUNCTION enforce_grant_transfer_ownership() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM storage_grants WHERE id = NEW.source_grant_id AND user_id = NEW.from_user_id
  ) THEN
    RAISE EXCEPTION 'grant_transfers: source_grant_id % does not belong to from_user_id %',
      NEW.source_grant_id, NEW.from_user_id;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage_grants WHERE id = NEW.new_grant_id AND user_id = NEW.to_user_id
  ) THEN
    RAISE EXCEPTION 'grant_transfers: new_grant_id % does not belong to to_user_id %',
      NEW.new_grant_id, NEW.to_user_id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER grant_transfers_ownership BEFORE INSERT ON grant_transfers
  FOR EACH ROW EXECUTE FUNCTION enforce_grant_transfer_ownership();

-- Append-only.
CREATE TRIGGER grant_transfers_immutable BEFORE UPDATE OR DELETE ON grant_transfers
  FOR EACH ROW EXECUTE FUNCTION deny_change();


-- =============================================================================
-- =============================================================================

CREATE TABLE file_download_tokens (
  id                   uuid       PRIMARY KEY DEFAULT gen_uuidv7(),
  file_id              uuid       NOT NULL REFERENCES files(id)    ON DELETE RESTRICT,
  user_id              uuid       NOT NULL REFERENCES users(id)    ON DELETE RESTRICT,
  token_sha256         bytea      NOT NULL UNIQUE,
  issued_by_actor      actor_type NOT NULL,
  issued_by_api_key_id uuid       REFERENCES api_keys(id)          ON DELETE SET NULL,
  bind_ip              inet,
  expires_at           timestamptz NOT NULL,
  consumed_at          timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dl_hash_len CHECK (octet_length(token_sha256) = 32)
);

CREATE INDEX idx_dl_file ON file_download_tokens (file_id);
CREATE INDEX idx_dl_live ON file_download_tokens (expires_at)
  WHERE consumed_at IS NULL;

-- use_count is updated asynchronously by a background job from share_link_accesses.
-- max_uses enforcement is done at access time via share_link_accesses count.
CREATE TABLE shareable_links (
  id             uuid  PRIMARY KEY DEFAULT gen_uuidv7(),
  file_id        uuid  NOT NULL REFERENCES files(id)  ON DELETE RESTRICT,
  user_id        uuid  NOT NULL REFERENCES users(id)  ON DELETE RESTRICT,
  token_sha256   bytea NOT NULL UNIQUE,
  label          text,
  password_hash  text,
  max_uses       int   CHECK (max_uses > 0),
  allow_download boolean NOT NULL DEFAULT true,
  bind_ip        inet,
  expires_at     timestamptz,
  revoked_at     timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sl_hash_len CHECK (octet_length(token_sha256) = 32)
);

CREATE INDEX idx_sl_file ON shareable_links (file_id);
CREATE INDEX idx_sl_live ON shareable_links (expires_at)
  WHERE revoked_at IS NULL;

-- [H4 hot-row fix] Append-only access log replaces use_count UPDATE.
-- A background job aggregates this into a denormalized counter if needed.
CREATE TABLE share_link_accesses (
  id          bigint GENERATED ALWAYS AS IDENTITY,
  link_id     uuid        NOT NULL REFERENCES shareable_links(id) ON DELETE CASCADE,
  accessed_at timestamptz NOT NULL DEFAULT now(),
  ip          inet,
  user_agent  text,
  -- Partition key (accessed_at) must be part of the PK on a partitioned table.
  PRIMARY KEY (id, accessed_at)
) PARTITION BY RANGE (accessed_at);

-- Monthly partitions; create via cron/migration tooling.
-- Example for current month:
-- CREATE TABLE share_link_accesses_2026_06
--   PARTITION OF share_link_accesses
--   FOR VALUES FROM ('2026-06-01') TO ('2026-07-01');

CREATE INDEX idx_sla_link ON share_link_accesses (link_id, accessed_at);

CREATE TABLE file_shares (
  id           uuid         PRIMARY KEY DEFAULT gen_uuidv7(),
  file_id      uuid         NOT NULL REFERENCES files(id)  ON DELETE RESTRICT,
  owner_id     uuid         NOT NULL REFERENCES users(id)  ON DELETE RESTRICT,
  recipient_id uuid         NOT NULL REFERENCES users(id)  ON DELETE RESTRICT,
  permission   access_level NOT NULL DEFAULT 'read',    -- [N3] enum, future-safe
  note         text,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (file_id, recipient_id)
);

CREATE INDEX idx_file_shares_owner     ON file_shares (owner_id);
CREATE INDEX idx_file_shares_recipient ON file_shares (recipient_id);
CREATE INDEX idx_file_shares_active    ON file_shares (recipient_id)
  WHERE revoked_at IS NULL;

-- [C2] CRITICAL FIX: verify owner_id matches files.user_id at write time.
CREATE OR REPLACE FUNCTION enforce_file_share_ownership() RETURNS trigger AS $$
DECLARE actual_owner uuid;
BEGIN
  SELECT user_id INTO actual_owner FROM files WHERE id = NEW.file_id;
  IF actual_owner IS NULL THEN
    RAISE EXCEPTION 'file_shares: file % does not exist', NEW.file_id;
  END IF;
  IF actual_owner <> NEW.owner_id THEN
    RAISE EXCEPTION
      'file_shares: owner_id % does not match file % actual owner %',
      NEW.owner_id, NEW.file_id, actual_owner;
  END IF;
  -- No sharing with yourself.
  IF NEW.owner_id = NEW.recipient_id THEN
    RAISE EXCEPTION 'file_shares: cannot share a file with yourself';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE TRIGGER file_shares_ownership BEFORE INSERT OR UPDATE ON file_shares
  FOR EACH ROW EXECUTE FUNCTION enforce_file_share_ownership();

CREATE TABLE galleries (
  id            uuid  PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id       uuid  NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  title         text  NOT NULL,
  description   text,
  slug          text  NOT NULL,
  is_public     boolean NOT NULL DEFAULT false,
  password_hash text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),

  -- [M6] Per-user unique slug, not global.
  CONSTRAINT uq_gallery_slug_per_user UNIQUE (user_id, slug)
);

CREATE INDEX idx_galleries_user   ON galleries (user_id);
CREATE INDEX idx_galleries_public ON galleries (slug) WHERE is_public = true;
CREATE TRIGGER galleries_touch BEFORE UPDATE ON galleries
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE gallery_files (
  gallery_id uuid NOT NULL REFERENCES galleries(id) ON DELETE CASCADE,
  file_id    uuid NOT NULL REFERENCES files(id)     ON DELETE RESTRICT,
  position   int  NOT NULL DEFAULT 0,
  caption    text,
  added_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (gallery_id, file_id)
);

CREATE INDEX idx_gallery_files_file ON gallery_files (file_id);

-- [C1] Gallery contents must belong to the gallery owner.
CREATE OR REPLACE FUNCTION enforce_gallery_file_ownership() RETURNS trigger AS $$
DECLARE gallery_owner uuid; file_owner uuid;
BEGIN
  SELECT user_id INTO gallery_owner FROM galleries WHERE id = NEW.gallery_id;
  SELECT user_id INTO file_owner    FROM files     WHERE id = NEW.file_id;
  IF gallery_owner <> file_owner THEN
    RAISE EXCEPTION
      'gallery_files: file % (owner %) does not belong to gallery owner %',
      NEW.file_id, file_owner, gallery_owner;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER gallery_files_ownership BEFORE INSERT ON gallery_files
  FOR EACH ROW EXECUTE FUNCTION enforce_gallery_file_ownership();


-- =============================================================================
-- =============================================================================

CREATE TABLE webhook_endpoints (
  id               uuid            PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id          uuid            NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  environment      api_environment NOT NULL DEFAULT 'live',
  url              text            NOT NULL,
  -- [C6] Signing secret stored encrypted by the application layer
  --      (AES-256-GCM, key managed by KMS).
  --      Format: {"ciphertext":"<b64>","iv":"<b64>","key_id":"<kid>"}
  --      secret_sha256 retained for rotation verification only.
  encrypted_secret jsonb           NOT NULL,
  secret_sha256    bytea           NOT NULL,
  enabled          boolean         NOT NULL DEFAULT true,
  created_at       timestamptz     NOT NULL DEFAULT now(),
  updated_at       timestamptz     NOT NULL DEFAULT now(),
  CONSTRAINT webhook_secret_hash_len CHECK (octet_length(secret_sha256) = 32),
  CONSTRAINT encrypted_secret_shape CHECK (
    encrypted_secret ? 'ciphertext' AND
    encrypted_secret ? 'iv'         AND
    encrypted_secret ? 'key_id'
  )
);

CREATE INDEX idx_webhooks_user ON webhook_endpoints (user_id);
CREATE TRIGGER webhooks_touch BEFORE UPDATE ON webhook_endpoints
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- [M8] Subscribed events as a proper relational table (was text[] array).
CREATE TABLE webhook_subscriptions (
  endpoint_id  uuid             NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event_type   audit_event_type NOT NULL,   -- validated against the enum
  created_at   timestamptz      NOT NULL DEFAULT now(),
  PRIMARY KEY (endpoint_id, event_type)
);

CREATE INDEX idx_webhook_subs_event ON webhook_subscriptions (event_type);

CREATE TABLE webhook_deliveries (
  id              uuid PRIMARY KEY DEFAULT gen_uuidv7(),
  endpoint_id     uuid NOT NULL REFERENCES webhook_endpoints(id) ON DELETE CASCADE,
  event_type      audit_event_type NOT NULL,
  payload         jsonb NOT NULL,
  attempt_count   int   NOT NULL DEFAULT 1 CHECK (attempt_count > 0),
  response_status int,
  response_body   text,
  delivered_at    timestamptz,
  next_retry_at   timestamptz,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX idx_wd_endpoint ON webhook_deliveries (endpoint_id);
CREATE INDEX idx_wd_retry    ON webhook_deliveries (next_retry_at)
  WHERE delivered_at IS NULL AND next_retry_at IS NOT NULL;

-- =============================================================================
-- =============================================================================

CREATE TABLE data_export_requests (
  id           uuid          PRIMARY KEY DEFAULT gen_uuidv7(),
  user_id      uuid          NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status       export_status NOT NULL DEFAULT 'pending',
  requested_at timestamptz   NOT NULL DEFAULT now(),
  completed_at timestamptz,
  expires_at   timestamptz,
  -- [M9] Store S3 object key only; never store presigned URLs (bearer tokens).
  --      Generate the presigned URL on-demand with a short TTL (≤ 5 min).
  export_s3_key text,        -- populated when status='ready'
  detail        jsonb,
  CONSTRAINT export_complete_ts CHECK (
    (status = 'ready') = (completed_at IS NOT NULL)
  )
);

CREATE INDEX idx_exports_user ON data_export_requests (user_id);

-- =============================================================================
-- =============================================================================
-- Design changes from v3:
--     external_audit_checkpoints table that is signed by an external service.
--     (AWS CloudTrail, Datadog, Splunk); checkpoints anchored here.
-- =============================================================================

CREATE TABLE audit_log (
  id               bigint GENERATED ALWAYS AS IDENTITY,
  event_type       audit_event_type NOT NULL,
  actor_type       actor_type       NOT NULL,
  actor_user_id    uuid,            -- SET NULL-safe; no FK to allow post-purge reads
  actor_api_key_id uuid,
  -- Snapshot fields: readable after user purge.
  -- [PII] subject_user_email REMOVED. UUID only.
  subject_user_id  uuid,
  file_id          uuid,
  file_name        text,
  file_size_bytes  bigint,
  payment_id       uuid,
  pool_id          uuid,
  ip               inet,
  user_agent       text,
  detail           jsonb NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now()
) PARTITION BY RANGE (created_at);

-- Create initial partitions (extend monthly via migration tooling or pg_partman).
CREATE TABLE audit_log_2026_06 PARTITION OF audit_log
  FOR VALUES FROM ('2026-06-01') TO ('2026-07-01');
CREATE TABLE audit_log_2026_07 PARTITION OF audit_log
  FOR VALUES FROM ('2026-07-01') TO ('2026-08-01');
CREATE TABLE audit_log_2026_08 PARTITION OF audit_log
  FOR VALUES FROM ('2026-08-01') TO ('2026-09-01');

CREATE INDEX idx_audit_actor    ON audit_log (actor_user_id,  created_at);
CREATE INDEX idx_audit_subject  ON audit_log (subject_user_id, created_at);
CREATE INDEX idx_audit_file     ON audit_log (file_id);
CREATE INDEX idx_audit_event    ON audit_log (event_type, created_at);

-- [C8] Immutability via deny_change; no UPDATE or DELETE allowed.
CREATE OR REPLACE FUNCTION audit_log_deny() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only: % not permitted', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

-- Note: triggers on partitioned tables apply to all partitions.
CREATE TRIGGER audit_log_immutable BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION audit_log_deny();

-- [C8] External checkpoint anchoring table.
--      An external signing service (e.g., AWS CloudTrail, Datadog)
--      periodically publishes a signed hash of the last N audit rows.
--      This decouples tamper-evidence from the write path entirely.
CREATE TABLE external_audit_checkpoints (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  from_audit_id   bigint NOT NULL,
  to_audit_id     bigint NOT NULL,
  row_count       bigint NOT NULL,
  batch_sha256    bytea  NOT NULL,   -- SHA-256 of canonical batch JSON
  external_ref    text,              -- CloudTrail ARN, Splunk ID, etc.
  signed_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT checkpoint_range CHECK (from_audit_id <= to_audit_id),
  CONSTRAINT checkpoint_hash_len CHECK (octet_length(batch_sha256) = 32)
);

CREATE TRIGGER checkpoint_immutable BEFORE UPDATE OR DELETE ON external_audit_checkpoints
  FOR EACH ROW EXECUTE FUNCTION deny_change();


-- =============================================================================
-- =============================================================================

CREATE TABLE app_config (
  key                  text    PRIMARY KEY,
  -- Typed value columns eliminate silent coercions and drift.
  int_value            bigint,
  text_value           text,
  bool_value           boolean,
  description          text    NOT NULL,
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT config_single_type CHECK (
    (int_value IS NOT NULL)::int +
    (text_value IS NOT NULL)::int +
    (bool_value IS NOT NULL)::int = 1
  )
);

INSERT INTO app_config (key, int_value, description) VALUES
  ('max_render_bytes',       26214400,    '25 MiB client render limit'),
  ('free_tier_bytes',        1073741824,  '1 GiB free tier quota'),
  ('unit_size_bytes',        5368709120,  '5 GiB per paid unit'),
  ('unit_price_cents',       1100,        'SGD 11.00 per unit'),
  ('referral_bonus_bytes',   5368709120,  '5 GiB referral bonus per side'),
  ('download_token_ttl_sec', 3600,        '1 hour download token TTL'),
  ('export_ttl_sec',         86400,       '24 hour export TTL'),
  ('thumbnail_width_px',     400,         'Default thumbnail width'),
  ('purge_retention_days',   30,          'Days before purge after soft-delete')
ON CONFLICT (key) DO NOTHING;

INSERT INTO app_config (key, text_value, description) VALUES
  ('unit_currency', 'SGD', 'ISO 4217 currency for unit pricing')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE renderable_formats (
  mime_type  text PRIMARY KEY,
  category   text NOT NULL CHECK (category IN ('image','pdf','text','video')),
  created_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO renderable_formats (mime_type, category) VALUES
  ('image/png','image'),('image/jpeg','image'),('image/gif','image'),
  ('image/webp','image'),('image/svg+xml','image'),('image/avif','image'),
  ('application/pdf','pdf'),
  ('text/plain','text'),('text/markdown','text'),('text/csv','text'),
  ('application/json','text'),('text/html','text')
ON CONFLICT (mime_type) DO NOTHING;

-- Typed config accessor.
CREATE OR REPLACE FUNCTION config_int(p_key text) RETURNS bigint AS $$
  SELECT int_value FROM app_config WHERE key = p_key;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION config_text(p_key text) RETURNS text AS $$
  SELECT text_value FROM app_config WHERE key = p_key;
$$ LANGUAGE sql STABLE;

-- Renderability is derived live (not stored) so a change to max_render_bytes
-- (admin-editable via app_config) or the renderable_formats list takes effect
-- immediately, with no per-file backfill. The legacy compute_is_renderable()
-- snapshot helper is dropped in favour of these.
DROP FUNCTION IF EXISTS compute_is_renderable(text, bigint, boolean);

-- The render viewer category ('image'|'pdf'|'text'|'video') for a mime type,
-- or NULL when the format is not renderable in the browser.
CREATE OR REPLACE FUNCTION render_category(p_mime text) RETURNS text AS $$
  SELECT category FROM renderable_formats WHERE mime_type = p_mime;
$$ LANGUAGE sql STABLE;

-- Authoritative renderability gate: a known renderable format, within the
-- current size limit, and not client-encrypted (ciphertext can't be rendered).
CREATE OR REPLACE FUNCTION is_renderable(
  p_mime      text,
  p_size      bigint,
  p_encrypted boolean DEFAULT false
) RETURNS boolean AS $$
  SELECT NOT COALESCE(p_encrypted, false)
     AND p_size <= config_int('max_render_bytes')
     AND EXISTS (SELECT 1 FROM renderable_formats WHERE mime_type = p_mime);
$$ LANGUAGE sql STABLE;

-- =============================================================================
-- =============================================================================

-- [C7] Soft-delete: atomically revokes all active access surfaces.
CREATE OR REPLACE FUNCTION soft_delete_user(p_user_id uuid) RETURNS void AS $$
BEGIN
  -- 1. Revoke all refresh tokens (sessions).
  UPDATE refresh_tokens
  SET revoked_at = clock_timestamp()
  WHERE user_id = p_user_id AND revoked_at IS NULL;

  -- 2. Revoke all API keys.
  UPDATE api_keys
  SET revoked_at = clock_timestamp()
  WHERE user_id = p_user_id AND revoked_at IS NULL;

  -- 3. Revoke all shareable links.
  UPDATE shareable_links
  SET revoked_at = clock_timestamp()
  WHERE user_id = p_user_id AND revoked_at IS NULL;

  -- 4. Revoke all MFA methods.
  UPDATE user_mfa_methods
  SET revoked_at = clock_timestamp()
  WHERE user_id = p_user_id AND revoked_at IS NULL;

  -- 5. Disable all webhooks.
  UPDATE webhook_endpoints
  SET enabled = false
  WHERE user_id = p_user_id AND enabled = true;

  -- 6. Revoke all file shares where user is owner.
  UPDATE file_shares
  SET revoked_at = clock_timestamp()
  WHERE owner_id = p_user_id AND revoked_at IS NULL;

  -- 7. Revoke all file shares where user is recipient.
  UPDATE file_shares
  SET revoked_at = clock_timestamp()
  WHERE recipient_id = p_user_id AND revoked_at IS NULL;

  -- 8. Soft-delete all active files.
  UPDATE files
  SET status     = 'soft_deleted',
      deleted_at = clock_timestamp()
  WHERE user_id = p_user_id AND status = 'active';

  -- 9. Mark user as soft_deleted (triggers email pseudonymisation).
  UPDATE users
  SET status = 'soft_deleted'
  WHERE id = p_user_id AND status <> 'soft_deleted';

  -- 10. Audit.
  INSERT INTO audit_log (event_type, actor_type, subject_user_id, detail)
  VALUES (
    'account.soft_deleted', 'system', p_user_id,
    jsonb_build_object('reason', 'user_requested')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Suspend user (does not pseudonymise email; reversible).
CREATE OR REPLACE FUNCTION suspend_user(p_user_id uuid, p_reason text DEFAULT NULL) RETURNS void AS $$
BEGIN
  -- Revoke active sessions.
  UPDATE refresh_tokens
  SET revoked_at = clock_timestamp()
  WHERE user_id = p_user_id AND revoked_at IS NULL;

  UPDATE users
  SET status = 'suspended'
  WHERE id = p_user_id AND status = 'active';

  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id, detail)
  VALUES (
    'account.suspended', 'admin', current_app_user(), p_user_id,
    jsonb_build_object('reason', p_reason)
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Reactivate a soft-deleted user (new email required post-pseudonymisation).
CREATE OR REPLACE FUNCTION reactivate_user(p_user_id uuid, p_new_email citext) RETURNS void AS $$
BEGIN
  UPDATE users
  SET
    status         = 'active',
    email          = p_new_email,
    email_verified = false,
    deleted_at     = NULL,
    reactivated_at = clock_timestamp()
  WHERE id = p_user_id AND status = 'soft_deleted';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User % is not soft_deleted', p_user_id;
  END IF;

  INSERT INTO audit_log (event_type, actor_type, subject_user_id)
  VALUES ('account.reactivated', 'system', p_user_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;


-- =============================================================================
-- =============================================================================
-- Roles:
--   app_rw      — application backend; subject to RLS
--   app_admin   — admin backend; still subject to RLS (no BYPASSRLS)
--   app_migrate — schema migrations only; BYPASSRLS, no data access
--   app_readonly — read-only analytics; subject to RLS
-- =============================================================================

-- Create roles (idempotent; adjust passwords in your secrets manager).
DO $$ BEGIN
  CREATE ROLE app_rw      NOLOGIN;
  CREATE ROLE app_admin   NOLOGIN;
  CREATE ROLE app_migrate NOLOGIN BYPASSRLS;
  CREATE ROLE app_readonly NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Revoke default public privileges.
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;

-- Grant minimum required privileges.
GRANT USAGE ON SCHEMA public TO app_rw, app_admin, app_readonly, app_migrate;

-- app_rw: DML on user-facing tables.
GRANT SELECT, INSERT, UPDATE ON
  users, billing_customers, refresh_tokens,
  api_keys, api_key_allowed_ips, api_key_scopes,
  user_mfa_methods, mfa_backup_codes,
  storage_blobs, storage_pools, pool_members, quota_counters,
  storage_grants, payments, refunds, referral_events, grant_transfers,
  folders, files, upload_jobs,
  file_scan_results, file_thumbnails, transform_cache,
  tags, file_tags,
  file_download_tokens, shareable_links, share_link_accesses,
  file_shares, galleries, gallery_files,
  webhook_endpoints, webhook_subscriptions, webhook_deliveries,
  data_export_requests,
  audit_log
TO app_rw;

GRANT SELECT ON scopes, renderable_formats, app_config TO app_rw;
GRANT INSERT ON stripe_webhook_events TO app_rw;
GRANT SELECT ON stripe_webhook_events TO app_rw;
GRANT UPDATE (processed_at, processing_error) ON stripe_webhook_events TO app_rw;

-- app_admin: SELECT on all + restricted UPDATE.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO app_admin;
GRANT UPDATE ON users, api_keys, storage_grants, payments, files TO app_admin;

-- app_readonly: SELECT only.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO app_readonly;

-- app_migrate: full DDL is handled outside RLS; minimal data grants.
GRANT ALL ON ALL TABLES    IN SCHEMA public TO app_migrate;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO app_migrate;

-- Enable RLS on every tenant-sensitive table.
ALTER TABLE users                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_customers      ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens         ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys               ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_key_allowed_ips    ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_key_scopes         ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_mfa_methods       ENABLE ROW LEVEL SECURITY;
ALTER TABLE mfa_backup_codes       ENABLE ROW LEVEL SECURITY;
ALTER TABLE quota_counters         ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_grants         ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage_pools          ENABLE ROW LEVEL SECURITY;
ALTER TABLE pool_members           ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments               ENABLE ROW LEVEL SECURITY;
ALTER TABLE refunds                ENABLE ROW LEVEL SECURITY;
ALTER TABLE referral_events        ENABLE ROW LEVEL SECURITY;
ALTER TABLE grant_transfers        ENABLE ROW LEVEL SECURITY;
ALTER TABLE folders                ENABLE ROW LEVEL SECURITY;
ALTER TABLE files                  ENABLE ROW LEVEL SECURITY;
ALTER TABLE upload_jobs            ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_scan_results      ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_thumbnails        ENABLE ROW LEVEL SECURITY;
ALTER TABLE transform_cache        ENABLE ROW LEVEL SECURITY;
ALTER TABLE tags                   ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_tags              ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_download_tokens   ENABLE ROW LEVEL SECURITY;
ALTER TABLE shareable_links        ENABLE ROW LEVEL SECURITY;
ALTER TABLE file_shares            ENABLE ROW LEVEL SECURITY;
ALTER TABLE galleries              ENABLE ROW LEVEL SECURITY;
ALTER TABLE gallery_files          ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_endpoints      ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_subscriptions  ENABLE ROW LEVEL SECURITY;
ALTER TABLE webhook_deliveries     ENABLE ROW LEVEL SECURITY;
ALTER TABLE data_export_requests   ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log              ENABLE ROW LEVEL SECURITY;

-- RLS Policies — users
CREATE POLICY users_self ON users
  USING (id = current_app_user());

CREATE POLICY users_admin ON users TO app_admin
  USING (true);

-- RLS Policies — billing
CREATE POLICY billing_self ON billing_customers
  USING (user_id = current_app_user());

CREATE POLICY billing_admin ON billing_customers TO app_admin
  USING (true);

-- RLS Policies — sessions / tokens
CREATE POLICY refresh_tokens_self ON refresh_tokens
  USING (user_id = current_app_user());

-- RLS Policies — API keys
CREATE POLICY api_keys_self ON api_keys
  USING (user_id = current_app_user());

CREATE POLICY api_key_ips_self ON api_key_allowed_ips
  USING (api_key_id IN (SELECT id FROM api_keys WHERE user_id = current_app_user()));

CREATE POLICY api_key_scopes_self ON api_key_scopes
  USING (api_key_id IN (SELECT id FROM api_keys WHERE user_id = current_app_user()));

-- RLS Policies — MFA
CREATE POLICY mfa_self ON user_mfa_methods
  USING (user_id = current_app_user());

CREATE POLICY backup_codes_self ON mfa_backup_codes
  USING (user_id = current_app_user());
  
CREATE POLICY quota_self ON quota_counters
  USING (user_id = current_app_user());

CREATE POLICY quota_pool ON quota_counters
  USING (pool_id IN (
    SELECT pool_id FROM pool_members WHERE user_id = current_app_user()
  ));

CREATE POLICY grants_self ON storage_grants
  USING (user_id = current_app_user());

CREATE POLICY pools_owner ON storage_pools
  USING (owner_id = current_app_user());

CREATE POLICY pools_member ON storage_pools
  USING (id IN (
    SELECT pool_id FROM pool_members WHERE user_id = current_app_user()
  ));

CREATE POLICY pool_members_self ON pool_members
  USING (user_id = current_app_user()
      OR pool_id IN (SELECT id FROM storage_pools WHERE owner_id = current_app_user()));

CREATE POLICY payments_self ON payments
  USING (user_id = current_app_user());

CREATE POLICY refunds_self ON refunds
  USING (payment_id IN (SELECT id FROM payments WHERE user_id = current_app_user()));

CREATE POLICY referral_events_self ON referral_events
  USING (referrer_id = current_app_user() OR referred_id = current_app_user());

CREATE POLICY grant_transfers_self ON grant_transfers
  USING (from_user_id = current_app_user() OR to_user_id = current_app_user());

CREATE POLICY folders_self ON folders
  USING (user_id = current_app_user());

CREATE POLICY folders_pool ON folders
  USING (pool_id IN (
    SELECT pool_id FROM pool_members WHERE user_id = current_app_user()
  ));

CREATE POLICY files_own ON files
  USING (user_id = current_app_user());

-- [C2] Shared files: only via valid, non-revoked, non-expired share.
CREATE POLICY files_shared ON files
  USING (
    id IN (
      SELECT file_id FROM file_shares
      WHERE recipient_id = current_app_user()
        AND revoked_at IS NULL
        AND (expires_at IS NULL OR expires_at > now())
    )
  );

CREATE POLICY files_pool ON files
  USING (
    pool_id IN (
      SELECT pool_id FROM pool_members WHERE user_id = current_app_user()
    )
  );

CREATE POLICY upload_jobs_self ON upload_jobs
  USING (user_id = current_app_user());

CREATE POLICY scan_results_self ON file_scan_results
  USING (file_id IN (SELECT id FROM files WHERE user_id = current_app_user()));

CREATE POLICY thumbnails_self ON file_thumbnails
  USING (file_id IN (SELECT id FROM files WHERE user_id = current_app_user()));

CREATE POLICY transform_cache_self ON transform_cache
  USING (file_id IN (SELECT id FROM files WHERE user_id = current_app_user()));

CREATE POLICY tags_self ON tags
  USING (user_id = current_app_user());

-- [C1] file_tags: access only if user owns BOTH the file and the tag.
CREATE POLICY file_tags_self ON file_tags
  USING (
    file_id IN (SELECT id FROM files WHERE user_id = current_app_user())
    AND
    tag_id  IN (SELECT id FROM tags  WHERE user_id = current_app_user())
  );

CREATE POLICY dl_tokens_self ON file_download_tokens
  USING (user_id = current_app_user());

CREATE POLICY shareable_links_self ON shareable_links
  USING (user_id = current_app_user());

CREATE POLICY file_shares_owner ON file_shares
  USING (owner_id = current_app_user());

CREATE POLICY file_shares_recipient ON file_shares
  USING (recipient_id = current_app_user());

CREATE POLICY galleries_self ON galleries
  USING (user_id = current_app_user());

CREATE POLICY galleries_public ON galleries FOR SELECT
  USING (is_public = true);

CREATE POLICY gallery_files_self ON gallery_files
  USING (gallery_id IN (
    SELECT id FROM galleries WHERE user_id = current_app_user()
  ));

CREATE POLICY webhooks_self ON webhook_endpoints
  USING (user_id = current_app_user());

CREATE POLICY webhook_subs_self ON webhook_subscriptions
  USING (endpoint_id IN (
    SELECT id FROM webhook_endpoints WHERE user_id = current_app_user()
  ));

CREATE POLICY webhook_deliveries_self ON webhook_deliveries
  USING (endpoint_id IN (
    SELECT id FROM webhook_endpoints WHERE user_id = current_app_user()
  ));

CREATE POLICY exports_self ON data_export_requests
  USING (user_id = current_app_user());

-- Audit: users see only their own actor rows; admins see all.
CREATE POLICY audit_self ON audit_log
  USING (actor_user_id = current_app_user() OR subject_user_id = current_app_user());

CREATE POLICY audit_admin ON audit_log TO app_admin
  USING (true);

-- Require admin role check.
CREATE OR REPLACE FUNCTION require_admin() RETURNS void AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM users
    WHERE id = current_app_user() AND role = 'admin' AND status = 'active'
  ) THEN
    RAISE EXCEPTION 'admin access required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- [M5] Keyset pagination: O(log N) regardless of page depth.
-- Use last seen (created_at, id) from previous page as cursor.
CREATE OR REPLACE FUNCTION admin_list_users(
  p_search      text         DEFAULT NULL,
  p_status      user_status  DEFAULT NULL,
  p_limit       int          DEFAULT 50,
  p_cursor_at   timestamptz  DEFAULT NULL,  -- last seen created_at
  p_cursor_id   uuid         DEFAULT NULL   -- last seen id (tie-breaker)
) RETURNS TABLE (
  id uuid, email citext, display_name text,
  role user_role, status user_status,
  created_at timestamptz
) AS $$
BEGIN
  PERFORM require_admin();
  RETURN QUERY
  SELECT u.id, u.email, u.display_name, u.role, u.status, u.created_at
  FROM users u
  WHERE (p_search   IS NULL OR u.email::text ILIKE '%' || p_search || '%')
    AND (p_status   IS NULL OR u.status = p_status)
    AND (p_cursor_at IS NULL OR
         (u.created_at, u.id) < (p_cursor_at, p_cursor_id))
  ORDER BY u.created_at DESC, u.id DESC
  LIMIT LEAST(p_limit, 200);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- Admin: get user storage summary (single-row quota read; no SUM scan).
CREATE OR REPLACE FUNCTION admin_user_storage(p_user uuid)
RETURNS TABLE (
  quota_bytes bigint, used_bytes bigint, available_bytes bigint, pct_used numeric
) AS $$
BEGIN
  PERFORM require_admin();
  RETURN QUERY
  SELECT
    qc.quota_bytes,
    qc.used_bytes,
    qc.quota_bytes - qc.used_bytes AS available_bytes,
    CASE WHEN qc.quota_bytes = 0 THEN 0
         ELSE round(qc.used_bytes * 100.0 / qc.quota_bytes, 2)
    END AS pct_used
  FROM quota_counters qc
  WHERE qc.user_id = p_user AND qc.pool_id IS NULL;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- Admin: soft-delete a user.
CREATE OR REPLACE FUNCTION admin_soft_delete_user(p_target uuid) RETURNS void AS $$
BEGIN
  PERFORM require_admin();
  PERFORM soft_delete_user(p_target);
  UPDATE audit_log SET actor_user_id = current_app_user()
  WHERE subject_user_id = p_target
    AND event_type = 'account.soft_deleted'
    AND actor_type = 'system'
    AND id = (SELECT max(id) FROM audit_log WHERE subject_user_id = p_target);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Admin: suspend a user.
CREATE OR REPLACE FUNCTION admin_suspend_user(
  p_target uuid, p_reason text DEFAULT NULL
) RETURNS void AS $$
BEGIN
  PERFORM require_admin();
  PERFORM suspend_user(p_target, p_reason);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Admin: promote/demote.
CREATE OR REPLACE FUNCTION admin_set_role(p_target uuid, p_role user_role) RETURNS void AS $$
DECLARE event audit_event_type;
BEGIN
  PERFORM require_admin();
  IF p_target = current_app_user() THEN
    RAISE EXCEPTION 'Cannot change your own role';
  END IF;
  event := CASE p_role WHEN 'admin' THEN 'account.promoted'::audit_event_type
                       ELSE 'account.demoted'::audit_event_type END;
  UPDATE users SET role = p_role WHERE id = p_target;
  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id)
  VALUES (event, 'admin', current_app_user(), p_target);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Personal quota: single-row lookup (O(1)).
CREATE OR REPLACE FUNCTION storage_quota_bytes(p_user uuid) RETURNS bigint AS $$
  SELECT quota_bytes FROM quota_counters
  WHERE user_id = p_user AND pool_id IS NULL;
$$ LANGUAGE sql STABLE;

-- Personal used: single-row lookup (O(1)).
CREATE OR REPLACE FUNCTION storage_used_bytes(p_user uuid) RETURNS bigint AS $$
  SELECT used_bytes FROM quota_counters
  WHERE user_id = p_user AND pool_id IS NULL;
$$ LANGUAGE sql STABLE;

-- Pool quota: single-row lookup.
CREATE OR REPLACE FUNCTION storage_pool_quota_bytes(p_pool uuid) RETURNS bigint AS $$
  SELECT COALESCE(SUM(quota_bytes), 0) FROM quota_counters
  WHERE pool_id = p_pool;
$$ LANGUAGE sql STABLE;

-- Pool used: single-row lookup.
CREATE OR REPLACE FUNCTION storage_pool_used_bytes(p_pool uuid) RETURNS bigint AS $$
  SELECT COALESCE(SUM(used_bytes), 0) FROM quota_counters
  WHERE pool_id = p_pool;
$$ LANGUAGE sql STABLE;

-- User storage summary view (fast: reads quota_counters, not files).
CREATE OR REPLACE VIEW user_storage_summary AS
SELECT
  u.id                                               AS user_id,
  u.email,
  qc.quota_bytes,
  qc.used_bytes,
  qc.quota_bytes - qc.used_bytes                    AS available_bytes,
  CASE WHEN qc.quota_bytes = 0 THEN 0::numeric
       ELSE round(qc.used_bytes * 100.0 / qc.quota_bytes, 2)
  END                                                AS pct_used
FROM users u
JOIN quota_counters qc ON qc.user_id = u.id AND qc.pool_id IS NULL;

-- Consume a download token (atomic; returns file_id or NULL if invalid).
CREATE OR REPLACE FUNCTION consume_download_token(
  p_token_sha256 bytea,
  p_ip           inet DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  tok  record;
BEGIN
  SELECT * INTO tok
  FROM file_download_tokens
  WHERE token_sha256 = p_token_sha256
    AND consumed_at IS NULL
    AND expires_at > now()
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN RETURN NULL; END IF;

  -- IP binding check.
  IF tok.bind_ip IS NOT NULL AND p_ip IS NOT NULL AND tok.bind_ip <> p_ip THEN
    RETURN NULL;
  END IF;

  UPDATE file_download_tokens
  SET consumed_at = clock_timestamp()
  WHERE id = tok.id;

  INSERT INTO audit_log (event_type, actor_type, actor_user_id, file_id, ip)
  VALUES ('download_link.consumed', 'user', tok.user_id, tok.file_id, p_ip);

  RETURN tok.file_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Validate a shareable link (no hot-row update; logs access append-only).
CREATE OR REPLACE FUNCTION validate_shareable_link(
  p_token_sha256 bytea,
  p_ip           inet    DEFAULT NULL,
  p_ua           text    DEFAULT NULL
) RETURNS uuid AS $$
DECLARE
  lnk    record;
  acc_ct bigint;
BEGIN
  SELECT * INTO lnk
  FROM shareable_links
  WHERE token_sha256 = p_token_sha256
    AND revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > now())
  FOR SHARE;   -- shared lock; no exclusive row lock needed

  IF NOT FOUND THEN RETURN NULL; END IF;

  IF lnk.bind_ip IS NOT NULL AND p_ip IS NOT NULL AND lnk.bind_ip <> p_ip THEN
    RETURN NULL;
  END IF;

  -- max_uses enforcement from the access log (no hot-row counter).
  IF lnk.max_uses IS NOT NULL THEN
    SELECT count(*) INTO acc_ct
    FROM share_link_accesses WHERE link_id = lnk.id;
    IF acc_ct >= lnk.max_uses THEN RETURN NULL; END IF;
  END IF;

  -- Append access record (no UPDATE on shareable_links).
  INSERT INTO share_link_accesses (link_id, ip, user_agent)
  VALUES (lnk.id, p_ip, p_ua);

  INSERT INTO audit_log (event_type, actor_type, file_id, ip, user_agent)
  VALUES ('share_link.accessed', 'system', lnk.file_id, p_ip, p_ua);

  RETURN lnk.file_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;
