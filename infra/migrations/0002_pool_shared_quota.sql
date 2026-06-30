-- 0002_pool_shared_quota.sql
--
-- Make storage pools usable as shared storage (not just a shared quota number):
--
--   1. Pool files charge the *shared* pool counter (the owner's (owner, pool)
--      quota_counters row) instead of a per-uploader (uploader, pool) row that
--      non-owner members never had — which made member uploads fail with
--      quota_exceeded and made the whole pool feature write-only for the owner.
--
--   2. New move_file_to_pool() lets a file's owner move it between personal
--      storage and a pool, re-accounting both counters atomically.
--
--   3. New 'file.moved' audit event.
--
-- Safe to run against a live database. Idempotent.

ALTER TYPE audit_event_type ADD VALUE IF NOT EXISTS 'file.moved';

-- (1) Shared pool quota accounting.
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

  IF TG_OP = 'INSERT' THEN
    UPDATE storage_blobs SET ref_count = ref_count + 1 WHERE id = NEW.blob_id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- (2) move_file_to_pool lives in app_functions.sql (re-applied by the migrate
-- runner). It is reproduced there; nothing to do here beyond the enum + trigger.
