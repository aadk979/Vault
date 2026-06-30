-- =============================================================================
-- Seed data: scopes catalogue, login roles, and a demo admin user.
-- Run AFTER schema.sql. Idempotent.
-- =============================================================================

-- Scopes referenced by api_key_scopes (F-SDK-03).
INSERT INTO scopes (scope, description) VALUES
  ('files:read',      'List and read file metadata'),
  ('files:write',     'Upload and modify files'),
  ('files:delete',    'Delete files'),
  ('files:download',  'Issue download links / fetch content'),
  ('shares:read',     'Read shareable links and shares'),
  ('shares:write',    'Create and revoke shares'),
  ('galleries:read',  'Read galleries'),
  ('galleries:write', 'Create and modify galleries'),
  ('webhooks:write',  'Manage webhook endpoints'),
  ('storage:read',    'Read storage/quota status')
ON CONFLICT (scope) DO NOTHING;

-- LOGIN roles the application actually connects with. The schema created the
-- NOLOGIN group roles (app_rw, app_admin, ...); here we create login users and
-- grant them membership. Passwords are local-dev only — override in production.
DO $$ BEGIN
  CREATE ROLE app_rw_login      LOGIN PASSWORD 'app_rw_pw'      IN ROLE app_rw;
  CREATE ROLE app_admin_login   LOGIN PASSWORD 'app_admin_pw'   IN ROLE app_admin;
  CREATE ROLE app_migrate_login LOGIN PASSWORD 'app_migrate_pw' IN ROLE app_migrate;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- The app roles must be able to set the RLS GUC.
ALTER ROLE app_rw_login    SET search_path = public;
ALTER ROLE app_admin_login SET search_path = public;

-- Allow app_rw / app_admin to execute the SECURITY DEFINER helpers + seq usage.
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw, app_admin;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_rw, app_admin, app_readonly;

-- A demo admin account so the admin panel is reachable out of the box.
-- password: "AdminPass!2026" (bcrypt cost 12). Email pre-verified.
INSERT INTO users (id, email, email_verified, password_hash, display_name, role, status, referral_code)
VALUES (
  gen_uuidv7(),
  'admin@example.com',
  true,
  '$2b$12$8XbqJ7t9bO9m0wZ8mF1eXuQ2t0Yt6mE7Zr3sV4uG5hK1nL2oP3qS',  -- placeholder; reset via seed script
  'Platform Admin',
  'admin',
  'active',
  'ADMIN001'
)
ON CONFLICT (email) DO NOTHING;
