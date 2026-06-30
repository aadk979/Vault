-- 0001_per_user_dedup.sql
--
-- Security fix: content-addressed dedup is now scoped per-user (a dedup hit is
-- only returned for content the requesting user already possesses). Cross-tenant
-- dedup let anyone who learned a file's SHA-256 claim its bytes without
-- possessing them, and leaked a cross-tenant existence oracle.
--
-- Because two tenants can now each hold an active blob with identical content,
-- the per-hash index on active blobs must no longer be UNIQUE.
--
-- Safe to run against a live database. Idempotent.

DROP INDEX IF EXISTS uq_blob_by_hash;
CREATE INDEX IF NOT EXISTS uq_blob_by_hash ON storage_blobs (content_sha256)
  WHERE status = 'active';
