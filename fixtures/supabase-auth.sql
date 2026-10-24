-- OFFLINE REHEARSAL FIXTURE ONLY: minimal managed-Supabase Auth shape.
-- Apply after anon/authenticated/service_role roles exist and before
-- 0002_supabase_admin_security.sql. It intentionally contains no real users,
-- credentials, JWT secrets, metadata, or production data.
--
-- The ownership/ACL shape is deliberate: managed auth is owned by
-- supabase_admin. postgres has schema USAGE without grant option, plus exact
-- column SELECT privileges with grant option. This proves migration 0002 does
-- not try to delegate auth schema USAGE to another executor role.
-- LOGIN is fixture-only: the rehearsal needs to simulate Supabase Auth's own
-- logout/ban writes over the disposable Unix socket. It is never an app role.
CREATE ROLE supabase_admin LOGIN NOINHERIT NOBYPASSRLS;
GRANT supabase_admin TO postgres WITH SET TRUE, INHERIT FALSE;

-- postgres has database CREATE in the isolated fixture but is not the managed
-- schema owner; creating with an explicit owner models the live relationship.
CREATE SCHEMA auth AUTHORIZATION supabase_admin;
SET ROLE supabase_admin;
REVOKE ALL ON SCHEMA auth FROM PUBLIC, anon, authenticated, service_role;

CREATE TYPE auth.aal_level AS ENUM ('aal1', 'aal2');

CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  banned_until timestamptz,
  deleted_at timestamptz
);

CREATE TABLE auth.sessions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  aal auth.aal_level NOT NULL DEFAULT 'aal1',
  not_after timestamptz
);

REVOKE ALL ON auth.users, auth.sessions FROM PUBLIC, anon, authenticated, service_role;
-- Deliberately no WITH GRANT OPTION here: this is the managed schema boundary.
GRANT USAGE ON SCHEMA auth TO postgres;
-- postgres-owned fixed SECURITY DEFINER helpers need only these columns.
GRANT SELECT (id, banned_until, deleted_at) ON auth.users TO postgres WITH GRANT OPTION;
GRANT SELECT (id, user_id, aal, not_after) ON auth.sessions TO postgres WITH GRANT OPTION;
-- The requested circles_admin.auth_subjects FK needs this DDL-only reference.
GRANT REFERENCES (id) ON auth.users TO postgres;
RESET ROLE;

-- postgres retains only its direct ACL grants; it is no longer a member/owner of
-- supabase_admin and therefore cannot grant auth schema USAGE to a new role.
REVOKE supabase_admin FROM postgres;
