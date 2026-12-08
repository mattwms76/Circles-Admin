-- Author: Grok
-- Transaction-bound source read authority. Apply only after the reviewed
-- 0001-0005 installation and parity/security grants; this additive migration
-- does not modify mobile source rows or grant the runtime source UPDATE.
BEGIN;

DO $scoped_read_preflight$
DECLARE
  v_schema_owner oid;
BEGIN
  SELECT n.nspowner INTO v_schema_owner
  FROM pg_catalog.pg_namespace AS n
  WHERE n.nspname = 'circles_admin';

  IF v_schema_owner IS NULL OR v_schema_owner <> current_user::regrole::oid THEN
    RAISE EXCEPTION 'Scoped read authority migration requires the circles_admin schema owner';
  END IF;
  IF to_regprocedure('circles_admin.supabase_session_allowed(text)') IS NULL THEN
    RAISE EXCEPTION 'Scoped read authority requires the installed provider-session predicate';
  END IF;
END;
$scoped_read_preflight$;

-- This boolean is intentionally owned by the circles_admin schema owner, not
-- the sealed native executor. It derives the source user from the bound
-- operator/openId/session/app identity, locks only its resolved parent circle
-- FOR SHARE, and exposes neither a source subject nor a raw catalog detail.
CREATE OR REPLACE FUNCTION circles_admin.scoped_read_allowed(
  p_operator_id uuid,
  p_open_id text,
  p_fingerprint text,
  p_app_id text,
  p_resource text,
  p_resource_id integer,
  p_requirement text
) RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $scoped_read_allowed$
DECLARE
  v_circle_id integer;
  v_circle_privacy text;
  v_operator_role text;
  v_source_user_id integer;
  v_source_role text;
  v_membership_role text;
BEGIN
  IF p_operator_id IS NULL
     OR p_open_id IS NULL
     OR p_fingerprint IS NULL
     OR p_app_id IS NULL
     OR btrim(p_app_id) = ''
     OR p_resource IS NULL
     OR p_requirement IS NULL
     OR p_resource_id IS NULL
     OR p_resource_id < 1
     OR p_resource NOT IN ('circle', 'post', 'stream', 'case')
     OR p_requirement NOT IN ('content', 'moderator', 'stream_moderator') THEN
    RETURN false;
  END IF;

  -- Lock durable authority in the same order as existing native source work:
  -- operator/session/source actor before parent circle. This prevents a reader
  -- from inverting a concurrent parent-first member removal after native actor
  -- validation. The identical facts are selected again below while the parent
  -- lock is held; this first result is intentionally not used for a decision.
  PERFORM 1
  FROM circles_admin.operators AS o
  JOIN circles_admin.sessions AS s ON s.operator_id = o.id
  JOIN circles_app.users AS u ON u."openId" = o.open_id
  WHERE o.id = p_operator_id
    AND o.open_id = p_open_id
    AND o.status = 'active'
    AND o.role IN ('owner', 'admin', 'moderator', 'analyst')
    AND s.fingerprint = p_fingerprint
    AND s.app_id = p_app_id
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND circles_admin.supabase_session_allowed(s.fingerprint::text)
  FOR SHARE OF o, s, u;
  IF NOT FOUND THEN RETURN false; END IF;

  -- Resolve a parent without giving the caller a source-row lock capability.
  -- The resolved circle is immediately re-read and held FOR SHARE below. Every
  -- supported membership removal first locks that parent circle FOR UPDATE, so a
  -- removal that commits first is observed before authorization and a reader
  -- that locks first completes its bounded projection before removal proceeds.
  CASE p_resource
    WHEN 'circle' THEN
      v_circle_id := p_resource_id;
    WHEN 'post' THEN
      SELECT p."circleId" INTO v_circle_id
      FROM circles_app.posts AS p
      WHERE p.id = p_resource_id;
      IF NOT FOUND THEN RETURN false; END IF;
    WHEN 'stream' THEN
      SELECT s."circleId" INTO v_circle_id
      FROM circles_app.streams AS s
      WHERE s.id = p_resource_id;
      IF NOT FOUND THEN RETURN false; END IF;
    WHEN 'case' THEN
      SELECT c."circleId" INTO v_circle_id
      FROM circles_app."moderationCases" AS c
      WHERE c.id = p_resource_id;
      IF NOT FOUND THEN RETURN false; END IF;
  END CASE;

  IF v_circle_id IS NOT NULL THEN
    SELECT c.id, c.privacy::text
      INTO v_circle_id, v_circle_privacy
    FROM circles_app.circles AS c
    WHERE c.id = v_circle_id
    FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;

  -- Re-evaluate authority while the parent lock is held. For a provider-tagged
  -- session, the fixed predicate additionally requires the live mapping,
  -- provider user/session, AAL2, and expiry; for an operator session it preserves
  -- the existing durable-session result. app_id is always current-app bound.
  SELECT o.role::text, u.id, u.role::text
    INTO v_operator_role, v_source_user_id, v_source_role
  FROM circles_admin.operators AS o
  JOIN circles_admin.sessions AS s ON s.operator_id = o.id
  JOIN circles_app.users AS u ON u."openId" = o.open_id
  WHERE o.id = p_operator_id
    AND o.open_id = p_open_id
    AND o.status = 'active'
    AND o.role IN ('owner', 'admin', 'moderator', 'analyst')
    AND s.fingerprint = p_fingerprint
    AND s.app_id = p_app_id
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND circles_admin.supabase_session_allowed(s.fingerprint::text)
  FOR SHARE OF o, s, u;
  IF NOT FOUND THEN RETURN false; END IF;

  -- A resource with no parent circle preserves the prior aggregate/content
  -- behavior: it is still durable-actor checked, but there is no parent-circle
  -- membership to authorize. Moderation always needs a concrete parent.
  IF v_circle_id IS NULL THEN
    RETURN p_requirement = 'content'
      OR (p_requirement = 'stream_moderator'
          AND v_operator_role IN ('owner', 'admin')
          AND v_source_role = 'admin');
  END IF;

  IF p_requirement = 'content' THEN
    IF v_circle_privacy = 'public'
       OR (v_operator_role IN ('owner', 'admin') AND v_source_role = 'admin') THEN
      RETURN true;
    END IF;
  ELSIF p_requirement = 'stream_moderator'
    AND v_operator_role IN ('owner', 'admin')
    AND v_source_role = 'admin' THEN
    RETURN true;
  END IF;

  SELECT m.role::text INTO v_membership_role
  FROM circles_app.memberships AS m
  WHERE m."circleId" = v_circle_id
    AND m."userId" = v_source_user_id;

  -- Ordinary approved members may read private content, but membership,
  -- moderation, and live-chat moderation remain owner/moderator scopes.
  IF p_requirement = 'content' THEN
    RETURN COALESCE(v_membership_role IN ('owner', 'moderator', 'member'), false);
  END IF;

  RETURN COALESCE(v_membership_role IN ('owner', 'moderator'), false);
END;
$scoped_read_allowed$;

-- CREATE OR REPLACE preserves an existing ACL. Normalize all non-owner grants
-- on every application of this additive migration before restoring the sole
-- callable runtime grant; PUBLIC is handled separately because it has no role
-- row in pg_roles.
DO $scoped_read_acl$
DECLARE
  v_grantee text;
BEGIN
  FOR v_grantee IN
    SELECT grantee.rolname
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    JOIN pg_catalog.aclexplode(
      COALESCE(p.proacl, pg_catalog.acldefault('f', p.proowner))
    ) AS acl ON true
    JOIN pg_catalog.pg_roles AS grantee ON grantee.oid = acl.grantee
    WHERE n.nspname = 'circles_admin'
      AND p.proname = 'scoped_read_allowed'
      AND pg_catalog.oidvectortypes(p.proargtypes) = 'uuid, text, text, text, text, integer, text'
      AND acl.privilege_type = 'EXECUTE'
      AND acl.grantee <> p.proowner
  LOOP
    EXECUTE format(
      'REVOKE ALL ON FUNCTION circles_admin.scoped_read_allowed(uuid, text, text, text, text, integer, text) FROM %I',
      v_grantee
    );
  END LOOP;
END;
$scoped_read_acl$;

REVOKE ALL ON FUNCTION circles_admin.scoped_read_allowed(uuid, text, text, text, text, integer, text)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.scoped_read_allowed(uuid, text, text, text, text, integer, text)
  TO circles_admin_runtime;

COMMIT;
