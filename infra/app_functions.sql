-- =============================================================================
-- Application helper functions (SECURITY DEFINER) for pre-auth and public flows.
-- These run as the function owner so they can operate before an RLS user context
-- exists (login, registration, refresh, API-key auth, public share/gallery,
-- Stripe webhook). Each returns only the minimum the backend needs.
-- Apply AFTER schema.sql + seed.sql. Idempotent (CREATE OR REPLACE).
-- =============================================================================

-- ---- Authentication --------------------------------------------------------

-- Register a new user. The grant_free_tier AFTER trigger creates the free grant
-- + personal quota_counters row. Returns the new id + referral_code.
CREATE OR REPLACE FUNCTION auth_register(
  p_email        citext,
  p_password_hash text,
  p_display_name text,
  p_referral_code text
) RETURNS TABLE (id uuid, referral_code text) AS $$
DECLARE new_id uuid; code text;
BEGIN
  -- Reject if an active/suspended account holds the email (soft-deleted emails
  -- are hashed to 'del:%' and never collide with a real address).
  IF EXISTS (SELECT 1 FROM users WHERE email = p_email) THEN
    RAISE EXCEPTION 'EMAIL_TAKEN';
  END IF;

  code := upper(substr(replace(encode(gen_random_bytes(6), 'base64'), '/', 'A'), 1, 8));
  INSERT INTO users (email, password_hash, display_name, referral_code)
  VALUES (p_email, p_password_hash, p_display_name, code)
  RETURNING users.id INTO new_id;

  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id)
  VALUES ('account.created', 'user', new_id, new_id);

  RETURN QUERY SELECT new_id, code;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Apply a referral: 5 GiB grant to both referrer and referred (permanent).
CREATE OR REPLACE FUNCTION auth_apply_referral(
  p_referrer_code text,
  p_referred_id   uuid
) RETURNS void AS $$
DECLARE
  v_referrer uuid;
  g_ref uuid; g_new uuid;
  bonus bigint := config_int('referral_bonus_bytes');
BEGIN
  SELECT id INTO v_referrer FROM users
   WHERE referral_code = p_referrer_code AND status = 'active';
  IF v_referrer IS NULL OR v_referrer = p_referred_id THEN RETURN; END IF;
  IF EXISTS (SELECT 1 FROM referral_events WHERE referred_id = p_referred_id) THEN RETURN; END IF;

  INSERT INTO storage_grants (user_id, grant_type, bytes, source_user_id)
    VALUES (v_referrer, 'referral_bonus', bonus, p_referred_id) RETURNING id INTO g_ref;
  INSERT INTO storage_grants (user_id, grant_type, bytes, source_user_id)
    VALUES (p_referred_id, 'referral_bonus', bonus, v_referrer) RETURNING id INTO g_new;

  INSERT INTO referral_events (referrer_id, referred_id, referrer_grant_id, referred_grant_id)
    VALUES (v_referrer, p_referred_id, g_ref, g_new);

  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id)
    VALUES ('referral.redeemed', 'system', v_referrer, p_referred_id);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Look up a user by email for login / forgot-password.
CREATE OR REPLACE FUNCTION auth_find_user_by_email(p_email citext)
RETURNS TABLE (
  id uuid, password_hash text, status user_status, role user_role,
  email_verified boolean, display_name text
) AS $$
  SELECT id, password_hash, status, role, email_verified, display_name
  FROM users WHERE email = p_email;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

-- Has the user any verified, active MFA method?
CREATE OR REPLACE FUNCTION auth_user_mfa(p_user uuid)
RETURNS TABLE (id uuid, method_type mfa_method_type, credential jsonb) AS $$
  SELECT id, method_type, credential FROM user_mfa_methods
  WHERE user_id = p_user AND verified = true AND revoked_at IS NULL;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

-- Consume an unused backup code (returns true if matched + marked used).
CREATE OR REPLACE FUNCTION auth_consume_backup_code(p_user uuid, p_hash bytea)
RETURNS boolean AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM mfa_backup_codes
   WHERE user_id = p_user AND code_sha256 = p_hash AND used_at IS NULL
   LIMIT 1;
  IF v_id IS NULL THEN RETURN false; END IF;
  UPDATE mfa_backup_codes SET used_at = clock_timestamp() WHERE id = v_id;
  RETURN true;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Create a refresh token, return jti.
CREATE OR REPLACE FUNCTION auth_create_refresh_token(
  p_user uuid, p_hash bytea, p_ua text, p_ip inet, p_expires timestamptz
) RETURNS uuid AS $$
  INSERT INTO refresh_tokens (user_id, token_sha256, user_agent, ip, expires_at)
  VALUES (p_user, p_hash, p_ua, p_ip, p_expires)
  RETURNING jti;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

-- Rotate a refresh token: validate old, revoke it, mint a new one.
CREATE OR REPLACE FUNCTION auth_rotate_refresh_token(
  p_old_hash bytea, p_new_hash bytea, p_ua text, p_ip inet, p_expires timestamptz
) RETURNS TABLE (user_id uuid, role user_role, jti uuid) AS $$
DECLARE tok record; v_role user_role; v_jti uuid;
BEGIN
  SELECT * INTO tok FROM refresh_tokens
   WHERE token_sha256 = p_old_hash AND revoked_at IS NULL AND expires_at > now()
   FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE refresh_tokens SET revoked_at = clock_timestamp() WHERE id = tok.id;
  SELECT u.role INTO v_role FROM users u WHERE u.id = tok.user_id AND u.status = 'active';
  IF v_role IS NULL THEN RETURN; END IF;

  INSERT INTO refresh_tokens (user_id, token_sha256, user_agent, ip, expires_at)
  VALUES (tok.user_id, p_new_hash, p_ua, p_ip, p_expires)
  RETURNING refresh_tokens.jti INTO v_jti;

  RETURN QUERY SELECT tok.user_id, v_role, v_jti;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION auth_revoke_refresh_by_hash(p_hash bytea) RETURNS void AS $$
  UPDATE refresh_tokens SET revoked_at = clock_timestamp()
  WHERE token_sha256 = p_hash AND revoked_at IS NULL;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION auth_mark_email_verified(p_user uuid) RETURNS void AS $$
  UPDATE users SET email_verified = true WHERE id = p_user;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION auth_set_password(p_user uuid, p_hash text) RETURNS void AS $$
  UPDATE users SET password_hash = p_hash WHERE id = p_user;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

-- Load a soft-deleted account for the reactivation flow.
CREATE OR REPLACE FUNCTION auth_get_for_reactivate(p_user uuid)
RETURNS TABLE (status user_status, password_hash text, purge_scheduled_at timestamptz) AS $$
  SELECT status, password_hash, purge_scheduled_at FROM users WHERE id = p_user;
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION auth_email_active(p_email citext) RETURNS boolean AS $$
  SELECT EXISTS (SELECT 1 FROM users WHERE email = p_email AND status <> 'soft_deleted');
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

-- Restore soft-deleted files after reactivation (within retention).
CREATE OR REPLACE FUNCTION auth_restore_user_files(p_user uuid) RETURNS void AS $$
  UPDATE files SET status = 'active', deleted_at = NULL
  WHERE user_id = p_user AND status = 'soft_deleted';
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

-- ---- API key authentication ------------------------------------------------

CREATE OR REPLACE FUNCTION authenticate_api_key(p_hash bytea)
RETURNS TABLE (
  api_key_id uuid, user_id uuid, environment api_environment,
  role user_role, status user_status, rate_limit_rpm int,
  scopes text[], allowed_ips inet[]
) AS $$
DECLARE k record;
BEGIN
  SELECT * INTO k FROM api_keys
   WHERE key_sha256 = p_hash AND revoked_at IS NULL
     AND (expires_at IS NULL OR expires_at > now());
  IF NOT FOUND THEN RETURN; END IF;

  UPDATE api_keys SET last_used_at = clock_timestamp() WHERE id = k.id;

  RETURN QUERY
  SELECT k.id, k.user_id, k.environment,
         u.role, u.status, k.rate_limit_rpm,
         COALESCE((SELECT array_agg(scope) FROM api_key_scopes WHERE api_key_id = k.id), '{}'),
         COALESCE((SELECT array_agg(ip_cidr) FROM api_key_allowed_ips WHERE api_key_id = k.id), '{}')
  FROM users u WHERE u.id = k.user_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ---- Public sharing --------------------------------------------------------

-- Whether a shareable link requires a password (checked before validate).
CREATE OR REPLACE FUNCTION share_link_password_hash(p_hash bytea)
RETURNS TABLE (password_hash text, allow_download boolean) AS $$
  SELECT password_hash, allow_download FROM shareable_links
  WHERE token_sha256 = p_hash AND revoked_at IS NULL
    AND (expires_at IS NULL OR expires_at > now());
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

-- Metadata + blob key for a shared file (server-side; never returned raw to client).
-- Only resolves files that are active AND have passed malware scanning
-- ('clean'/'skipped'). Pending, queued, infected or errored files return no row,
-- so no public serving path (download token, share link) can hand out their
-- bytes — this is the single chokepoint that gates public access on scan state.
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

-- Public gallery resolution by slug (first public match). Returns gallery meta.
CREATE OR REPLACE FUNCTION gallery_public_meta(p_slug text)
RETURNS TABLE (id uuid, title text, description text, password_hash text) AS $$
  SELECT id, title, description, password_hash FROM galleries
  WHERE slug = p_slug AND is_public = true
  ORDER BY created_at ASC LIMIT 1;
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

-- ---- Stripe webhook --------------------------------------------------------

-- Idempotently complete a payment + issue the purchased grant.
CREATE OR REPLACE FUNCTION stripe_complete_payment(p_session_id text)
RETURNS TABLE (payment_id uuid, user_id uuid) AS $$
DECLARE p record;
BEGIN
  SELECT * INTO p FROM payments WHERE stripe_checkout_session_id = p_session_id;
  IF NOT FOUND THEN RETURN; END IF;
  IF p.status = 'succeeded' THEN
    RETURN QUERY SELECT p.id, p.user_id; RETURN;   -- already processed
  END IF;

  UPDATE payments SET status = 'succeeded', succeeded_at = clock_timestamp() WHERE id = p.id;

  INSERT INTO storage_grants (user_id, grant_type, bytes, payment_id)
  VALUES (p.user_id, 'purchase', p.bytes_granted, p.id);

  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id, payment_id)
  VALUES ('payment.succeeded', 'stripe_webhook', p.user_id, p.user_id, p.id);

  RETURN QUERY SELECT p.id, p.user_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Mark a stripe event processed; returns false if already seen (idempotency).
CREATE OR REPLACE FUNCTION stripe_claim_event(p_id text, p_type text, p_payload jsonb)
RETURNS boolean AS $$
BEGIN
  INSERT INTO stripe_webhook_events (id, type, payload) VALUES (p_id, p_type, p_payload);
  RETURN true;
EXCEPTION WHEN unique_violation THEN
  RETURN false;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ---- Recipient lookup for shares / gifts -----------------------------------

CREATE OR REPLACE FUNCTION find_active_user_by_email(p_email citext)
RETURNS uuid AS $$
  SELECT id FROM users WHERE email = p_email AND status = 'active';
$$ LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp;

-- ---- Grant gift / transfer -------------------------------------------------

-- Revoke the sender's grant and issue an equivalent grant to the recipient,
-- recording the move in grant_transfers (append-only). Crosses RLS tenants so
-- it must be SECURITY DEFINER. The caller (p_from) is verified to own the source.
CREATE OR REPLACE FUNCTION transfer_grant(
  p_from uuid, p_grant_id uuid, p_to uuid, p_type transfer_type
) RETURNS uuid AS $$
DECLARE g record; v_new uuid; v_event audit_event_type;
BEGIN
  IF p_from = p_to THEN RAISE EXCEPTION 'cannot transfer to yourself'; END IF;

  SELECT * INTO g FROM storage_grants
   WHERE id = p_grant_id AND user_id = p_from AND revoked_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'grant not found or not yours'; END IF;

  UPDATE storage_grants SET revoked_at = clock_timestamp() WHERE id = g.id;

  INSERT INTO storage_grants (user_id, grant_type, bytes, source_user_id, note)
  VALUES (p_to, 'adjustment', g.bytes, p_from, 'transfer:'||p_type::text)
  RETURNING id INTO v_new;

  INSERT INTO grant_transfers (from_user_id, to_user_id, source_grant_id, new_grant_id, transfer_type)
  VALUES (p_from, p_to, g.id, v_new, p_type);

  v_event := CASE p_type WHEN 'gift' THEN 'grant.gifted'::audit_event_type
                         ELSE 'grant.transferred'::audit_event_type END;
  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id, detail)
  VALUES (v_event, 'user', p_from, p_to, jsonb_build_object('bytes', g.bytes));

  RETURN v_new;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Reallocate one of the owner's personal grants into a pool counter.
CREATE OR REPLACE FUNCTION allocate_grant_to_pool(
  p_owner uuid, p_grant_id uuid, p_pool uuid
) RETURNS uuid AS $$
DECLARE g record; v_new uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage_pools WHERE id = p_pool AND owner_id = p_owner) THEN
    RAISE EXCEPTION 'not pool owner';
  END IF;
  SELECT * INTO g FROM storage_grants
   WHERE id = p_grant_id AND user_id = p_owner AND pool_id IS NULL AND revoked_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'grant not found or not yours'; END IF;

  UPDATE storage_grants SET revoked_at = clock_timestamp() WHERE id = g.id;
  INSERT INTO storage_grants (user_id, grant_type, bytes, pool_id, note)
  VALUES (p_owner, 'adjustment', g.bytes, p_pool, 'pool-allocation')
  RETURNING id INTO v_new;
  RETURN v_new;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- Move an active file between the caller's personal storage and a pool (or
-- between pools), re-accounting the shared quota counters. SECURITY DEFINER
-- because the destination pool counter belongs to the pool owner, which a
-- member cannot update under RLS. Charges/credits by pool_id (shared counter)
-- for pool sides and (user, NULL) for the personal side, mirroring
-- enforce_file_quota. p_pool = NULL moves the file back to personal storage.
CREATE OR REPLACE FUNCTION move_file_to_pool(
  p_user uuid, p_file uuid, p_pool uuid
) RETURNS void AS $$
DECLARE
  f      record;
  v_size bigint;
  v_avail bigint;
BEGIN
  -- Only the file's owner (uploader) may move it. Lock it for the duration.
  SELECT * INTO f FROM files WHERE id = p_file AND user_id = p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'file not found or not yours'; END IF;
  IF f.status <> 'active' THEN RAISE EXCEPTION 'file not active'; END IF;
  IF f.pool_id IS NOT DISTINCT FROM p_pool THEN RETURN; END IF;  -- no-op

  SELECT size_bytes INTO v_size FROM storage_blobs WHERE id = f.blob_id;

  -- Destination must exist and have headroom.
  IF p_pool IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pool_members
       WHERE pool_id = p_pool AND user_id = p_user AND accepted_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'not a pool member';
    END IF;
    SELECT quota_bytes - used_bytes INTO v_avail FROM quota_counters WHERE pool_id = p_pool;
  ELSE
    SELECT quota_bytes - used_bytes INTO v_avail
      FROM quota_counters WHERE user_id = p_user AND pool_id IS NULL;
  END IF;
  IF v_avail IS NULL OR v_avail < v_size THEN
    RAISE EXCEPTION 'quota_exceeded';
  END IF;

  -- Re-home the file. Folders are scoped to a single pool/personal space, so
  -- the file leaves any folder it was in (lands at the destination root).
  UPDATE files SET pool_id = p_pool, folder_id = NULL WHERE id = f.id;

  -- Debit the source counter.
  IF f.pool_id IS NOT NULL THEN
    UPDATE quota_counters SET used_bytes = used_bytes - v_size, updated_at = clock_timestamp()
     WHERE pool_id = f.pool_id;
  ELSE
    UPDATE quota_counters SET used_bytes = used_bytes - v_size, updated_at = clock_timestamp()
     WHERE user_id = p_user AND pool_id IS NULL;
  END IF;

  -- Credit the destination counter.
  IF p_pool IS NOT NULL THEN
    UPDATE quota_counters SET used_bytes = used_bytes + v_size, updated_at = clock_timestamp()
     WHERE pool_id = p_pool;
  ELSE
    UPDATE quota_counters SET used_bytes = used_bytes + v_size, updated_at = clock_timestamp()
     WHERE user_id = p_user AND pool_id IS NULL;
  END IF;

  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id, file_id, pool_id, file_size_bytes, detail)
  VALUES ('file.moved', 'user', p_user, p_user, f.id, p_pool, v_size,
          jsonb_build_object('from_pool', f.pool_id, 'to_pool', p_pool));
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- ---- Admin helpers (metadata only; never blob storage keys) ----------------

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

CREATE OR REPLACE FUNCTION admin_soft_delete_file(p_user uuid, p_file uuid) RETURNS void AS $$
BEGIN
  PERFORM require_admin();
  UPDATE files SET status='soft_deleted', deleted_at=clock_timestamp()
  WHERE id = p_file AND user_id = p_user AND status='active';
  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id, file_id)
  VALUES ('file.delete', 'admin', current_app_user(), p_user, p_file);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

CREATE OR REPLACE FUNCTION admin_unsuspend_user(p_user uuid) RETURNS void AS $$
BEGIN
  PERFORM require_admin();
  UPDATE users SET status='active' WHERE id = p_user AND status='suspended';
  INSERT INTO audit_log (event_type, actor_type, actor_user_id, subject_user_id)
  VALUES ('account.unsuspended', 'admin', current_app_user(), p_user);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

-- App-enforced last-admin guard for the demote handler.
CREATE OR REPLACE FUNCTION admin_count_active_admins() RETURNS int AS $$
  SELECT count(*)::int FROM users WHERE role='admin' AND status='active';
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp;

-- Admin: update an integer app_config value (e.g. the render size limit).
-- SECURITY DEFINER so app_admin (which has no direct UPDATE on app_config) can
-- write through this audited, whitelisted chokepoint only.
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

-- Grant execute to the application roles.
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_rw, app_admin;
