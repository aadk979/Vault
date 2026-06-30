-- 0003_dynamic_renderability.sql
--
-- Renderability is no longer a per-file stored snapshot. It is derived live from
-- (mime_type, size, client_encrypted) against the renderable_formats list and
-- the admin-editable app_config('max_render_bytes') limit. This means changing
-- the limit (or the supported-format list) takes effect immediately for every
-- file, with no backfill.
--
--   1. Drop the files.is_renderable column + its CHECK constraint.
--   2. Replace compute_is_renderable() with render_category() + is_renderable().
--   3. Re-point share_public_meta / gallery_public_files / admin_list_user_files
--      at the live is_renderable() function.
--   4. Add admin_update_config_int() so an admin can change the render limit at
--      runtime, plus the 'admin.config_updated' audit event.
--
-- Safe to run against a live database. Idempotent. Run each statement in
-- autocommit (psql -f) so the new enum value is usable by later statements.

ALTER TYPE audit_event_type ADD VALUE IF NOT EXISTS 'admin.config_updated';

-- (1) Drop the stored snapshot + dependent constraint.
ALTER TABLE files DROP CONSTRAINT IF EXISTS files_encrypted_not_renderable;
ALTER TABLE files DROP COLUMN IF EXISTS is_renderable;

-- (2) Live renderability helpers.
DROP FUNCTION IF EXISTS compute_is_renderable(text, bigint, boolean);

CREATE OR REPLACE FUNCTION render_category(p_mime text) RETURNS text AS $$
  SELECT category FROM renderable_formats WHERE mime_type = p_mime;
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION is_renderable(
  p_mime      text,
  p_size      bigint,
  p_encrypted boolean DEFAULT false
) RETURNS boolean AS $$
  SELECT NOT COALESCE(p_encrypted, false)
     AND p_size <= config_int('max_render_bytes')
     AND EXISTS (SELECT 1 FROM renderable_formats WHERE mime_type = p_mime);
$$ LANGUAGE sql STABLE;

-- (3) Re-point the functions that exposed the old column.
CREATE OR REPLACE FUNCTION share_public_meta(p_file uuid)
RETURNS TABLE (
  file_id uuid, original_filename text, size_bytes bigint, mime_type text,
  is_renderable boolean, uploader_name text, storage_key text, storage_bucket text
) AS $$
  SELECT f.id, f.original_filename, b.size_bytes, f.mime_type,
         is_renderable(f.mime_type, b.size_bytes, f.client_encrypted),
         u.display_name, b.storage_key, b.storage_bucket
  FROM files f
  JOIN storage_blobs b ON b.id = f.blob_id
  JOIN users u ON u.id = f.user_id
  WHERE f.id = p_file
    AND f.status = 'active'
    AND f.scan_status IN ('clean', 'skipped');
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION gallery_public_files(p_gallery uuid)
RETURNS TABLE (file_id uuid, caption text, "position" int, storage_key text) AS $$
  SELECT gf.file_id, gf.caption, gf.position, b.storage_key
  FROM gallery_files gf
  JOIN files f ON f.id = gf.file_id
  JOIN storage_blobs b ON b.id = f.blob_id
  WHERE gf.gallery_id = p_gallery
    AND is_renderable(f.mime_type, b.size_bytes, f.client_encrypted)
    AND f.status = 'active'
    AND f.scan_status IN ('clean', 'skipped')
  ORDER BY gf.position ASC;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION admin_list_user_files(p_user uuid, p_limit int DEFAULT 100)
RETURNS TABLE (
  id uuid, original_filename text, mime_type text, size_bytes bigint,
  is_renderable boolean, client_encrypted boolean, scan_status text,
  status file_status, created_at timestamptz
) AS $$
BEGIN
  PERFORM require_admin();
  RETURN QUERY
  SELECT f.id, f.original_filename, f.mime_type, b.size_bytes,
         is_renderable(f.mime_type, b.size_bytes, f.client_encrypted),
         f.client_encrypted, f.scan_status, f.status, f.created_at
  FROM files f JOIN storage_blobs b ON b.id = f.blob_id
  WHERE f.user_id = p_user
  ORDER BY f.created_at DESC
  LIMIT LEAST(p_limit, 500);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- (4) Admin-editable render limit.
CREATE OR REPLACE FUNCTION admin_update_config_int(p_key text, p_value bigint) RETURNS void AS $$
BEGIN
  PERFORM require_admin();
  IF p_key NOT IN ('max_render_bytes') THEN
    RAISE EXCEPTION 'config key % is not admin-updatable', p_key;
  END IF;
  IF p_value IS NULL OR p_value < 0 THEN
    RAISE EXCEPTION 'config value must be a non-negative integer';
  END IF;
  UPDATE app_config SET int_value = p_value, updated_at = now() WHERE key = p_key;
  INSERT INTO audit_log (event_type, actor_type, actor_user_id, detail)
  VALUES ('admin.config_updated', 'admin', current_app_user(),
          jsonb_build_object('key', p_key, 'value', p_value));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_rw, app_admin;
