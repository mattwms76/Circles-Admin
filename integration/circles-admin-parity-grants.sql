-- Circles current-mobile-model parity activation (additive; do not rewrite applied migrations).
--
-- Run manually as the circles_app/circles_admin schema owner after reviewing this
-- file against the captured current 27-table contract. It deliberately does not
-- create users, source data, status/verification fields, or desired-state overlays.
-- The standalone admin login role receives projection SELECTs and EXECUTE only;
-- source writes occur only inside the reviewed SECURITY DEFINER functions below.
BEGIN;
-- Retire the obsolete report-overlay helper before exact callable preflight.
-- Unexpected dependencies or missing owner authority fail the outer transaction.
DROP FUNCTION IF EXISTS circles_admin.native_report_review_allowed(uuid,text,text,integer);
DO $preflight$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND (rolsuper OR rolcreaterole)) THEN
    RAISE EXCEPTION 'Parity activation requires the authorized role-management principal';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname IN ('circles_app','circles_admin') AND c.relkind IN ('r','p')
      AND NOT pg_has_role(current_user,c.relowner,'USAGE')
  ) THEN
    RAISE EXCEPTION 'Parity activation requires ownership authority for the affected relations';
  END IF;
END;
$preflight$;

DO $roles$
DECLARE
  v_runtime pg_catalog.pg_roles%ROWTYPE;
  v_schema_owner oid;
  v_current oid;
  v_member record;
BEGIN
  SELECT admin_schema.nspowner
    INTO v_schema_owner
    FROM pg_catalog.pg_namespace AS admin_schema
   WHERE admin_schema.nspname = 'circles_admin';
  SELECT role.oid
    INTO v_current
    FROM pg_catalog.pg_roles AS role
   WHERE role.rolname = current_user;
  IF v_schema_owner IS NULL OR v_current IS NULL OR v_current <> v_schema_owner THEN
    RAISE EXCEPTION 'Admin runtime bootstrap requires the circles_admin schema owner';
  END IF;

  SELECT *
    INTO v_runtime
    FROM pg_catalog.pg_roles
   WHERE rolname = 'circles_admin_runtime';
  IF NOT FOUND THEN
    CREATE ROLE circles_admin_runtime
      LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    SELECT *
      INTO v_runtime
      FROM pg_catalog.pg_roles
     WHERE rolname = 'circles_admin_runtime';
  END IF;

  -- Existing roles are inspected but never repaired. PostgreSQL 16/17 may
  -- retain only the schema owner's direct ADMIN creator edge with no SET or
  -- INHERIT capability; no other incoming, outgoing, or transitive path is
  -- compatible with the dedicated LOGIN runtime boundary.
  IF NOT v_runtime.rolcanlogin
     OR v_runtime.rolinherit
     OR v_runtime.rolsuper
     OR v_runtime.rolcreatedb
     OR v_runtime.rolcreaterole
     OR v_runtime.rolreplication
     OR v_runtime.rolbypassrls THEN
    RAISE EXCEPTION
      'Admin runtime must retain LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS';
  END IF;
  FOR v_member IN
    SELECT membership.*
      FROM pg_catalog.pg_auth_members AS membership
     WHERE membership.roleid = v_runtime.oid
  LOOP
    IF v_member.member <> v_schema_owner
       OR NOT v_member.admin_option
       OR v_member.inherit_option
       OR v_member.set_option THEN
      RAISE EXCEPTION 'Admin runtime has an unapproved direct membership edge';
    END IF;
  END LOOP;
  IF EXISTS (
    WITH RECURSIVE incoming(member_oid, path, depth) AS (
      SELECT membership.member,
             ARRAY[membership.roleid, membership.member]::oid[],
             1
        FROM pg_catalog.pg_auth_members AS membership
       WHERE membership.roleid = v_runtime.oid
      UNION ALL
      SELECT membership.member,
             incoming.path || membership.member,
             incoming.depth + 1
        FROM pg_catalog.pg_auth_members AS membership
        JOIN incoming ON membership.roleid = incoming.member_oid
       WHERE NOT membership.member = ANY(incoming.path)
         AND incoming.depth < 64
    )
    SELECT 1 FROM incoming WHERE depth > 1
  ) THEN
    RAISE EXCEPTION 'Admin runtime has an unapproved transitive incoming membership';
  END IF;
  IF EXISTS (
    WITH RECURSIVE outgoing(role_oid, path, depth) AS (
      SELECT membership.roleid,
             ARRAY[membership.member, membership.roleid]::oid[],
             1
        FROM pg_catalog.pg_auth_members AS membership
       WHERE membership.member = v_runtime.oid
      UNION ALL
      SELECT membership.roleid,
             outgoing.path || membership.roleid,
             outgoing.depth + 1
        FROM pg_catalog.pg_auth_members AS membership
        JOIN outgoing ON membership.member = outgoing.role_oid
       WHERE NOT membership.roleid = ANY(outgoing.path)
         AND outgoing.depth < 64
    )
    SELECT 1 FROM outgoing
  ) THEN
    RAISE EXCEPTION 'Admin runtime has an unapproved outgoing membership';
  END IF;
END;
$roles$;

-- Reject, rather than repair, any retained executor capability. The sole
-- permitted membership is PostgreSQL 16's creator ADMIN edge for the exact
-- circles_admin schema owner; its SET and INHERIT options are sealed below.
-- This block runs before every source privilege, policy, or function DDL.
DO $native_executor_preflight$
DECLARE
  v_executor pg_catalog.pg_roles%ROWTYPE;
  v_schema_owner oid;
  v_current oid;
  v_preexisting boolean;
  v_member record;
  v_function record;
  v_acl record;
  v_name_count integer;
BEGIN
  SELECT n.nspowner INTO v_schema_owner
  FROM pg_catalog.pg_namespace n
  WHERE n.nspname = 'circles_admin';
  SELECT oid INTO v_current FROM pg_catalog.pg_roles WHERE rolname = current_user;
  IF v_schema_owner IS NULL OR v_current IS NULL THEN
    RAISE EXCEPTION 'Native executor sealing requires the existing circles_admin schema owner';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_native_executor'
  ) INTO v_preexisting;
  IF NOT v_preexisting THEN
    -- A non-superuser creator receives an ADMIN membership on PostgreSQL 16.
    -- It is a narrowly scoped bootstrap edge only when the creator owns the
    -- admin schema; immediately remove SET/INHERIT before any capability grant.
    IF v_current <> v_schema_owner THEN
      RAISE EXCEPTION 'Native executor bootstrap requires the circles_admin schema owner';
    END IF;
    CREATE ROLE circles_admin_native_executor NOLOGIN NOSUPERUSER NOCREATEROLE NOINHERIT NOBYPASSRLS;
    IF EXISTS (
      SELECT 1
      FROM pg_catalog.pg_auth_members m
      JOIN pg_catalog.pg_roles executor ON executor.oid = m.roleid
      WHERE executor.rolname = 'circles_admin_native_executor'
        AND m.member = v_current
    ) THEN
      SELECT m.* INTO v_member
      FROM pg_catalog.pg_auth_members m
      JOIN pg_catalog.pg_roles executor ON executor.oid = m.roleid
      WHERE executor.rolname = 'circles_admin_native_executor'
        AND m.member = v_current;
      IF NOT v_member.admin_option THEN
        RAISE EXCEPTION 'Native executor creator edge is missing ADMIN authority';
      END IF;
      IF v_member.inherit_option OR v_member.set_option THEN
        RAISE EXCEPTION 'Native executor creator edge must have SET and INHERIT disabled';
      END IF;
    END IF;
  END IF;

  SELECT * INTO v_executor
  FROM pg_catalog.pg_roles
  WHERE rolname = 'circles_admin_native_executor';
  IF NOT FOUND
     OR v_executor.rolcanlogin
     OR v_executor.rolsuper
     OR v_executor.rolcreaterole
     OR v_executor.rolbypassrls
     OR v_executor.rolinherit THEN
    RAISE EXCEPTION 'Native executor must retain NOLOGIN NOSUPERUSER NOCREATEROLE NOBYPASSRLS NOINHERIT';
  END IF;

  -- A direct member can SET the executor unless both PG16 options are false.
  -- No other direct member, and no transitive member at all, is acceptable.
  FOR v_member IN
    SELECT m.*, member_role.rolname AS member_name
    FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles member_role ON member_role.oid = m.member
    WHERE m.roleid = v_executor.oid
  LOOP
    IF v_member.member <> v_schema_owner
       OR NOT v_member.admin_option
       OR v_member.inherit_option
       OR v_member.set_option THEN
      RAISE EXCEPTION 'Native executor has an unapproved direct membership edge';
    END IF;
  END LOOP;
  IF EXISTS (
    WITH RECURSIVE incoming(member_oid, path, depth) AS (
      SELECT m.member, ARRAY[m.roleid, m.member]::oid[], 1
      FROM pg_catalog.pg_auth_members m
      WHERE m.roleid = v_executor.oid
      UNION ALL
      SELECT m.member, incoming.path || m.member, incoming.depth + 1
      FROM pg_catalog.pg_auth_members m
      JOIN incoming ON m.roleid = incoming.member_oid
      WHERE NOT m.member = ANY(incoming.path)
        AND incoming.depth < 64
    )
    SELECT 1 FROM incoming WHERE depth > 1
  ) THEN
    RAISE EXCEPTION 'Native executor has an unapproved transitive incoming membership';
  END IF;
  IF EXISTS (
    WITH RECURSIVE outgoing(role_oid, path, depth) AS (
      SELECT m.roleid, ARRAY[m.member, m.roleid]::oid[], 1
      FROM pg_catalog.pg_auth_members m
      WHERE m.member = v_executor.oid
      UNION ALL
      SELECT m.roleid, outgoing.path || m.roleid, outgoing.depth + 1
      FROM pg_catalog.pg_auth_members m
      JOIN outgoing ON m.member = outgoing.role_oid
      WHERE NOT m.roleid = ANY(outgoing.path)
        AND outgoing.depth < 64
    )
    SELECT 1 FROM outgoing
  ) THEN
    RAISE EXCEPTION 'Native executor has an unapproved outgoing membership';
  END IF;

  -- Reapplication must not convert an old executor-owned helper into a new
  -- source-DML capability. Known native functions may exist, but must already
  -- have their exact owner/definer/path contract and no unapproved EXECUTE ACL.
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE p.proowner = v_executor.oid
      AND (n.nspname <> 'circles_admin' OR p.proname NOT IN (
        'native_require_actor', 'native_append_audit', 'native_profile_correct',
        'native_circle_home', 'native_circle_pin', 'native_membership_approve',
        'native_membership_role', 'native_membership_remove', 'native_moderation_resolve',
        'native_stream_force_end', 'native_circle_home_read',
        'native_assert_replay'
      ))
  ) THEN
    RAISE EXCEPTION 'Native executor owns an unexpected callable helper';
  END IF;

  FOR v_function IN
    SELECT *
    FROM (VALUES
      ('native_require_actor', 'uuid, text, text', false),
      ('native_append_audit', 'uuid, text, text, integer, uuid, text, text, text, text, text, jsonb', false),
      ('native_profile_correct', 'uuid, text, text, uuid, text, text, integer, text, text, text', true),
      ('native_circle_home', 'uuid, text, text, uuid, text, text, integer, text, jsonb', true),
      ('native_circle_pin', 'uuid, text, text, uuid, text, text, integer, integer', true),
      ('native_membership_approve', 'uuid, text, text, uuid, text, text, integer, integer', true),
      ('native_membership_role', 'uuid, text, text, uuid, text, text, integer, integer, text', true),
      ('native_membership_remove', 'uuid, text, text, uuid, text, text, integer, integer', true),
      ('native_moderation_resolve', 'uuid, text, text, uuid, text, text, integer, integer, text', true),
      ('native_stream_force_end', 'uuid, text, text, uuid, text, text, integer', true),
      ('native_circle_home_read', 'uuid, text, text, integer', true),
      ('native_assert_replay', 'uuid, text, text, text, integer, integer', true)
    ) AS expected(proname, argtypes, runtime_callable)
  LOOP
    SELECT count(*) INTO v_name_count
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'circles_admin' AND p.proname = v_function.proname;
    IF v_name_count = 0 THEN
      CONTINUE;
    END IF;
    IF v_name_count <> 1 THEN
      RAISE EXCEPTION 'Native executor function has an unexpected overload';
    END IF;
    SELECT p.* INTO v_member
    FROM pg_catalog.pg_proc p
    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'circles_admin'
      AND p.proname = v_function.proname
      AND p.prokind = 'f'
      AND pg_catalog.oidvectortypes(p.proargtypes) = v_function.argtypes;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Native executor function has an unexpected signature';
    END IF;
    IF v_member.proowner <> v_executor.oid
       OR NOT v_member.prosecdef
       OR NOT ('search_path=pg_catalog, circles_admin, circles_app' = ANY(COALESCE(v_member.proconfig, ARRAY[]::text[]))) THEN
      RAISE EXCEPTION 'Native executor function violates its reviewed definer contract';
    END IF;
    FOR v_acl IN
      SELECT acl.*
      FROM pg_catalog.aclexplode(COALESCE(v_member.proacl, pg_catalog.acldefault('f', v_member.proowner))) acl
      WHERE acl.privilege_type = 'EXECUTE'
    LOOP
      IF v_acl.grantee = 0
         OR (v_acl.grantee <> v_member.proowner
             AND (NOT v_function.runtime_callable
                  OR v_acl.grantee <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_runtime'))) THEN
        RAISE EXCEPTION 'Native executor function has an unapproved EXECUTE grantee';
      END IF;
    END LOOP;
  END LOOP;
END;
$native_executor_preflight$;

REVOKE CREATE ON SCHEMA circles_admin FROM PUBLIC;
REVOKE CREATE ON SCHEMA circles_app FROM PUBLIC;
REVOKE ALL ON SCHEMA circles_app FROM PUBLIC;
GRANT USAGE ON SCHEMA circles_app TO circles_admin_runtime, circles_admin_native_executor;
GRANT USAGE ON SCHEMA circles_admin TO circles_admin_runtime, circles_admin_native_executor;

-- The existing immutable audit is the durable native-operation idempotency log.
-- Digest and metadata deliberately never store a moderation note, profile text,
-- media URL, or other private mutation value.
ALTER TABLE circles_admin.audit
  ADD COLUMN IF NOT EXISTS request_digest char(64),
  ADD COLUMN IF NOT EXISTS request_metadata jsonb NOT NULL DEFAULT '{}'::jsonb;
DO $audit_check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = 'circles_admin.audit'::regclass
      AND conname = 'circles_admin_audit_request_digest_check'
  ) THEN
    ALTER TABLE circles_admin.audit ADD CONSTRAINT circles_admin_audit_request_digest_check
      CHECK (request_digest IS NULL OR request_digest ~ '^[a-f0-9]{64}$');
  END IF;
END;
$audit_check$;

-- The parity role cannot retain table-level source CRUD from an older generic
-- grants artifact. Safe generic browse gets explicit column grants only.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA circles_app FROM circles_admin_runtime;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA circles_app FROM circles_admin_runtime;
REVOKE ALL PRIVILEGES ON circles_admin.audit FROM circles_admin_runtime;
GRANT SELECT, INSERT ON circles_admin.audit TO circles_admin_runtime;
GRANT SELECT ON circles_admin.operators, circles_admin.sessions TO circles_admin_runtime;

GRANT SELECT (id, "openId", name, email, role, "createdAt", "lastSignedIn") ON circles_app.users TO circles_admin_runtime;
GRANT SELECT ("userId", name, handle, bio, avatar, cover, "createdAt", "updatedAt") ON circles_app.profiles TO circles_admin_runtime;
GRANT SELECT (id, "ownerId", name, description, category, privacy, image, color, "createdAt", "updatedAt") ON circles_app.circles TO circles_admin_runtime;
GRANT SELECT (id, "circleId", "userId", role, "createdAt", "updatedAt") ON circles_app.memberships TO circles_admin_runtime;
GRANT SELECT (id, "authorId", "circleId", text, "mediaType", "createdAt", "updatedAt") ON circles_app.posts TO circles_admin_runtime;
GRANT SELECT (id, "postId", text, "createdAt", "updatedAt") ON circles_app.comments TO circles_admin_runtime;
GRANT SELECT (id, "postId", reason, "createdAt", "updatedAt") ON circles_app.reports TO circles_admin_runtime;
GRANT SELECT ("postId", type, "createdAt") ON circles_app.reactions TO circles_admin_runtime;
GRANT SELECT ("postId") ON circles_app.bookmarks TO circles_admin_runtime;
GRANT SELECT ("createdAt") ON circles_app.follows TO circles_admin_runtime;
GRANT SELECT ("streamId", "lastSeenAt", "leftAt") ON circles_app."liveViewers" TO circles_admin_runtime;
GRANT SELECT ("hostId", "streamId", "lastHeartbeatAt") ON circles_app."activeHostLeases" TO circles_admin_runtime;
GRANT SELECT (id, "hostId", title, "circleId", thumbnail, status, "createdAt", "endedAt", "readyAt") ON circles_app.streams TO circles_admin_runtime;
GRANT SELECT (id, "streamId", "userName", avatar, text, "createdAt") ON circles_app."liveChat" TO circles_admin_runtime;
GRANT SELECT (kind, "readAt") ON circles_app."activityItems" TO circles_admin_runtime;
GRANT SELECT ("mimeType", bytes, "claimedAt") ON circles_app."socialUploads" TO circles_admin_runtime;
GRANT SELECT (id, "circleId", "postId", "sourcePostId", status, "reportCount", reasons, "createdAt", "lastReportedAt", "resolvedAt") ON circles_app."moderationCases" TO circles_admin_runtime;
GRANT SELECT (id, "caseId", "reviewerId", decision, note, "createdAt") ON circles_app."moderationActions" TO circles_admin_runtime;

-- Explicit admin-role RLS policies apply only to the narrow tables/columns above.
-- The policy list is a reviewed allowlist; additive policies do not replace the
-- captured mobile runtime policies and are intentionally not treated as schema drift.
DO $read_policies$
DECLARE
  source_table text;
  policy_name text;
BEGIN
  FOREACH source_table IN ARRAY ARRAY[
    'users', 'profiles', 'circles', 'memberships', 'posts', 'comments', 'reports',
    'reactions', 'bookmarks', 'follows', 'liveViewers', 'activeHostLeases', 'streams',
    'liveChat', 'activityItems', 'socialUploads', 'moderationCases', 'moderationActions'
  ]
  LOOP
    policy_name := 'circles_admin_parity_read_' || lower(source_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON circles_app.%I', policy_name, source_table);
    EXECUTE format(
      'CREATE POLICY %I ON circles_app.%I FOR SELECT TO circles_admin_runtime USING (true)',
      policy_name, source_table
    );
  END LOOP;
END;
$read_policies$;
DROP POLICY IF EXISTS circles_admin_native_exec_reports ON circles_app.reports;
-- Narrow executor privileges. It is non-login and is only used while a reviewed
-- function is executing. It has no UPDATE/DELETE privilege on audit or immutable
-- moderation actions, and the runtime role receives no source-table write grant.
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA circles_app FROM circles_admin_native_executor;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA circles_app FROM circles_admin_native_executor;
REVOKE ALL PRIVILEGES ON circles_admin.audit FROM circles_admin_native_executor;
GRANT SELECT ON circles_admin.operators, circles_admin.sessions TO circles_admin_native_executor;
-- PostgreSQL row locks require UPDATE privilege on at least one column. These
-- metadata-only column privileges belong solely to this sealed NOLOGIN role;
-- no native function changes them, and identity/role/expiry columns remain denied.
GRANT UPDATE (last_active_at) ON circles_admin.operators TO circles_admin_native_executor;
GRANT UPDATE (created_at) ON circles_admin.sessions TO circles_admin_native_executor;
GRANT INSERT ON circles_admin.audit TO circles_admin_native_executor;
GRANT SELECT (actor_operator_id, request_id) ON circles_admin.audit TO circles_admin_native_executor;

GRANT SELECT ON circles_app.users TO circles_admin_native_executor;
GRANT UPDATE ("updatedAt") ON circles_app.users TO circles_admin_native_executor;
GRANT SELECT, UPDATE (name, handle, bio, "updatedAt") ON circles_app.profiles TO circles_admin_native_executor;
GRANT SELECT, UPDATE ("welcomeMessage", rules, "pinnedPostId", "updatedAt") ON circles_app.circles TO circles_admin_native_executor;
GRANT SELECT, UPDATE (role, "updatedAt"), DELETE ON circles_app.memberships TO circles_admin_native_executor;
GRANT SELECT, DELETE ON circles_app.posts TO circles_admin_native_executor;
GRANT SELECT ON circles_app."activityPreferences", circles_app."activityCirclePreferences" TO circles_admin_native_executor;
GRANT INSERT ON circles_app."activityItems" TO circles_admin_native_executor;
GRANT SELECT ("recipientId", kind, "sourceId") ON circles_app."activityItems" TO circles_admin_native_executor;
GRANT SELECT, UPDATE (status, "resolvedAt") ON circles_app."moderationCases" TO circles_admin_native_executor;
GRANT SELECT, INSERT ON circles_app."moderationActions" TO circles_admin_native_executor;
GRANT SELECT, UPDATE (status, "endedAt") ON circles_app.streams TO circles_admin_native_executor;
-- The consumer-equivalent force-end path creates the per-host serialization
-- row before it locks the stream. It may insert only hostId and perform the
-- no-op hostId conflict update; lease assignment/timestamp remain the only
-- other mutable lease columns for the sealed executor.
GRANT SELECT, INSERT ("hostId"), UPDATE ("hostId", "streamId", "lastHeartbeatAt") ON circles_app."activeHostLeases" TO circles_admin_native_executor;
GRANT SELECT ("streamId"), DELETE ON circles_app."liveSignals" TO circles_admin_native_executor;

-- Do not grant UPDATE or DELETE on circles_app."moderationActions" or circles_admin.audit.
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON circles_app."moderationActions" FROM circles_admin_native_executor;
REVOKE UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON circles_admin.audit FROM circles_admin_native_executor;

DO $sequences$
DECLARE
  source_table text;
  source_sequence text;
BEGIN
  FOREACH source_table IN ARRAY ARRAY['activityItems', 'moderationActions']
  LOOP
    source_sequence := pg_get_serial_sequence(format('circles_app.%I', source_table), 'id');
    IF source_sequence IS NOT NULL THEN
      EXECUTE format('GRANT USAGE ON SEQUENCE %s TO circles_admin_native_executor', source_sequence);
    END IF;
  END LOOP;
END;
$sequences$;

-- Security-definer execution remains subject to FORCE RLS. Supply an explicit
-- native-executor policy for exactly the operation dependency set, never an
-- application-wide grant or a policy on protected conversations/messages/etc.
DO $native_policies$
DECLARE
  source_table text;
  policy_name text;
BEGIN
  FOREACH source_table IN ARRAY ARRAY[
    'users', 'profiles', 'circles', 'memberships', 'posts', 'activityPreferences',
    'activityCirclePreferences', 'activityItems', 'moderationCases', 'moderationActions',
    'streams', 'activeHostLeases', 'liveSignals'
  ]
  LOOP
    policy_name := 'circles_admin_native_exec_' || lower(source_table);
    EXECUTE format('DROP POLICY IF EXISTS %I ON circles_app.%I', policy_name, source_table);
    EXECUTE format(
      'CREATE POLICY %I ON circles_app.%I FOR ALL TO circles_admin_native_executor USING (true) WITH CHECK (true)',
      policy_name, source_table
    );
  END LOOP;
END;
$native_policies$;

-- Replace the legacy public audit policy with role-specific read/append policies.
DROP POLICY IF EXISTS circles_admin_audit_runtime ON circles_admin.audit;
DROP POLICY IF EXISTS circles_admin_parity_audit_read ON circles_admin.audit;
DROP POLICY IF EXISTS circles_admin_native_audit_append ON circles_admin.audit;
CREATE POLICY circles_admin_parity_audit_read ON circles_admin.audit
  FOR SELECT TO circles_admin_runtime USING (true);
DROP POLICY IF EXISTS circles_admin_parity_audit_append ON circles_admin.audit;
CREATE POLICY circles_admin_parity_audit_append ON circles_admin.audit
  FOR INSERT TO circles_admin_runtime WITH CHECK (
    EXISTS (SELECT 1 FROM circles_admin.operators o
      WHERE o.id=actor_operator_id AND o.status='active' AND o.role=actor_role)
  );
CREATE POLICY circles_admin_native_audit_append ON circles_admin.audit
  FOR INSERT TO circles_admin_native_executor WITH CHECK (true);

-- The executor needs explicit policy access to the durable operator/session facts.
DROP POLICY IF EXISTS circles_admin_native_operators_read ON circles_admin.operators;
DROP POLICY IF EXISTS circles_admin_native_sessions_read ON circles_admin.sessions;
CREATE POLICY circles_admin_native_operators_read ON circles_admin.operators
  FOR SELECT TO circles_admin_native_executor USING (true);
CREATE POLICY circles_admin_native_sessions_read ON circles_admin.sessions
  FOR SELECT TO circles_admin_native_executor USING (true);
-- Row-lock eligibility does not permit real metadata/identity/session writes.
DROP POLICY IF EXISTS circles_admin_native_operators_lock ON circles_admin.operators;
CREATE POLICY circles_admin_native_operators_lock ON circles_admin.operators AS RESTRICTIVE
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (false);
DROP POLICY IF EXISTS circles_admin_native_sessions_lock ON circles_admin.sessions;
CREATE POLICY circles_admin_native_sessions_lock ON circles_admin.sessions AS RESTRICTIVE
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (false);
DROP POLICY IF EXISTS circles_admin_native_users_lock_only ON circles_app.users;
CREATE POLICY circles_admin_native_users_lock_only ON circles_app.users AS RESTRICTIVE
  FOR UPDATE TO circles_admin_native_executor USING (true) WITH CHECK (false);

DROP POLICY IF EXISTS circles_admin_native_exec_reports ON circles_app.reports;

-- Temporarily qualify the sealed role to own functions. Supabase postgres is
-- CREATEROLE/BYPASSRLS but NOT a superuser; never grant executor membership to runtime.
DO $ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.parity_principal', current_user, true);
  PERFORM set_config('circles_admin.parity_had_set', pg_has_role(current_user,'circles_admin_native_executor','SET')::text, true);
  PERFORM set_config('circles_admin.parity_had_member', pg_has_role(current_user,'circles_admin_native_executor','MEMBER')::text, true);
  PERFORM set_config('circles_admin.parity_had_create', has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE')::text, true);
  IF NOT pg_has_role(current_user,'circles_admin_native_executor','SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE', current_user);
  END IF;
  IF NOT has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') THEN
    GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
  END IF;
END;
$ownership_setup$;
SELECT set_config('role','circles_admin_native_executor',true);

CREATE OR REPLACE FUNCTION circles_admin.native_require_actor(
  p_operator_id uuid,
  p_open_id text,
  p_session_fingerprint text
) RETURNS TABLE(source_user_id integer, operator_name text, operator_role text, source_role text)
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
BEGIN
  SELECT u.id, o.name, o.role, u.role::text
  INTO source_user_id, operator_name, operator_role, source_role
  FROM circles_admin.operators o
  JOIN circles_admin.sessions s ON s.operator_id = o.id
  JOIN circles_app.users u ON u."openId" = o.open_id
  WHERE o.id = p_operator_id
    AND o.open_id = p_open_id
    AND s.fingerprint = p_session_fingerprint
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND o.status = 'active'
  FOR UPDATE OF o, s, u;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN active operator, session, and source actor are required' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_append_audit(
  p_actor_operator_id uuid,
  p_actor_name text,
  p_actor_role text,
  p_source_user_id integer,
  p_request_id uuid,
  p_request_digest text,
  p_action text,
  p_target_kind text,
  p_target_id text,
  p_note text,
  p_metadata jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  -- ECMAScript String.prototype.trim whitespace and line terminators. Keep
  -- this inline because the sealed executor's callable/helper allowlist is
  -- intentionally closed.
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_note text := btrim(p_note, v_trim_chars);
BEGIN
  IF p_note IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST request digest is invalid' USING ERRCODE = 'P0001';
  END IF;
  -- Source moderation decisions permit a blank, trimmed note. Every other
  -- native audit action retains the existing nonblank five-code-point rule.
  IF char_length(v_note) > 500
     OR (p_action <> 'moderation.resolve' AND char_length(v_note) < 5) THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST note length is invalid' USING ERRCODE = 'P0001';
  END IF;
  IF EXISTS (
    SELECT 1 FROM circles_admin.audit
    WHERE actor_operator_id = p_actor_operator_id AND request_id = p_request_id
  ) THEN
    RAISE EXCEPTION 'NATIVE_CONFLICT request id has already been used' USING ERRCODE = 'P0001';
  END IF;
  INSERT INTO circles_admin.audit (
    id, actor_operator_id, actor_name, actor_role, request_id, action,
    target_kind, target_id, note, request_digest, request_metadata
  ) VALUES (
    p_request_id, p_actor_operator_id, p_actor_name, p_actor_role, p_request_id,
    p_action, p_target_kind, p_target_id, v_note, p_request_digest,
    jsonb_build_object(
      'sourceUserId', p_source_user_id,
      'noteCodePoints', char_length(v_note),
      'metadata', COALESCE(p_metadata, '{}'::jsonb)
    )
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_profile_correct(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_request_id uuid,
  p_request_digest text, p_note text, p_target_user_id integer,
  p_name text, p_handle text, p_bio text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_target record;
  -- ECMAScript String.prototype.trim whitespace and line terminators. Do not
  -- introduce a callable helper: the executor's helper allowlist is sealed.
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_name text := btrim(p_name, v_trim_chars);
  v_raw_handle text := btrim(p_handle, v_trim_chars);
  v_handle text := lower(regexp_replace(v_raw_handle, '^@+', ''));
  v_bio text := btrim(p_bio, v_trim_chars);
  v_name_utf16_length integer;
  v_bio_utf16_length integer;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint);
  IF v_actor.operator_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN profile correction requires owner or admin' USING ERRCODE = 'P0001';
  END IF;
  -- PostgreSQL text length is Unicode-code-point based. Sum one unit per
  -- code point plus one extra for each astral code point to match JavaScript
  -- String.length (UTF-16 code units) exactly for valid PostgreSQL UTF-8 text.
  SELECT COALESCE(sum(CASE WHEN ascii(substr(v_name, position, 1)) > 65535 THEN 2 ELSE 1 END), 0)::integer
    INTO v_name_utf16_length
    FROM generate_series(1, char_length(v_name)) AS code_point(position);
  SELECT COALESCE(sum(CASE WHEN ascii(substr(v_bio, position, 1)) > 65535 THEN 2 ELSE 1 END), 0)::integer
    INTO v_bio_utf16_length
    FROM generate_series(1, char_length(v_bio)) AS code_point(position);
  IF p_name IS NULL OR p_handle IS NULL OR p_bio IS NULL
     OR v_name_utf16_length < 1 OR v_name_utf16_length > 120
     -- The raw handle regex is ASCII-only, so PostgreSQL character length and
     -- UTF-16 code-unit length are identical after the source trim.
     OR char_length(v_raw_handle) < 2 OR char_length(v_raw_handle) > 48
     OR v_raw_handle !~ '^@?[a-zA-Z0-9_.-]+$'
     OR char_length(v_handle) < 1 OR char_length(v_handle) > 48
     OR v_handle !~ '^[a-z0-9_.-]+$' OR v_bio_utf16_length > 2000 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST public profile fields are invalid' USING ERRCODE = 'P0001';
  END IF;
  SELECT u.id, u.role::text AS source_role,
         EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.open_id = u."openId" AND o.status = 'active') AS is_operator
  INTO v_target
  FROM circles_app.users u WHERE u.id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_NOT_FOUND profile target was not found' USING ERRCODE = 'P0001';
  END IF;
  IF v_target.id = v_actor.source_user_id OR v_target.source_role = 'admin' OR v_target.is_operator THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN self, platform-admin, and operator profiles are protected' USING ERRCODE = 'P0001';
  END IF;
  UPDATE circles_app.profiles
  SET name = v_name, handle = v_handle, bio = v_bio, "updatedAt" = now()
  WHERE "userId" = p_target_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NATIVE_NOT_FOUND profile target was not found' USING ERRCODE = 'P0001';
  END IF;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'profile.correct', 'user', p_target_user_id::text, p_note,
    jsonb_build_object('targetUserId', p_target_user_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_circle_home(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_welcome_message text, p_rules jsonb
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_rule_value jsonb;
  v_rule text;
  v_rule_key text;
  v_rules jsonb := '[]'::jsonb;
  v_seen text[] := ARRAY[]::text[];
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_welcome text := btrim(p_welcome_message, v_trim_chars);
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint);
  IF v_actor.operator_role = 'analyst' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot manage circle home' USING ERRCODE = 'P0001';
  END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  IF jsonb_typeof(p_rules) <> 'array' OR jsonb_array_length(p_rules) > 10 OR char_length(v_welcome) > 2000 THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST circle home content is invalid' USING ERRCODE = 'P0001';
  END IF;
  FOR v_rule_value IN SELECT value FROM jsonb_array_elements(p_rules)
  LOOP
    IF jsonb_typeof(v_rule_value) <> 'string' THEN
      RAISE EXCEPTION 'NATIVE_BAD_REQUEST circle rule must be text' USING ERRCODE = 'P0001';
    END IF;
    v_rule := btrim(v_rule_value #>> '{}', v_trim_chars);
    v_rule_key := translate(v_rule, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz');
    IF v_rule = '' OR char_length(v_rule) > 300 OR v_rule ~ E'[\r\n]' OR v_rule_key = ANY(v_seen) THEN
      RAISE EXCEPTION 'NATIVE_BAD_REQUEST circle rule is invalid' USING ERRCODE = 'P0001';
    END IF;
    v_seen := array_append(v_seen, v_rule_key);
    v_rules := v_rules || jsonb_build_array(v_rule);
  END LOOP;
  UPDATE circles_app.circles
  SET "welcomeMessage" = v_welcome, rules = v_rules, "updatedAt" = now()
  WHERE id = p_circle_id
    AND ("welcomeMessage" IS DISTINCT FROM v_welcome OR rules IS DISTINCT FROM v_rules);
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'circle.home', 'circle', p_circle_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'ruleCount', jsonb_array_length(v_rules))
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_circle_pin(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_post_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot pin content' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  IF p_post_id IS NOT NULL THEN
    PERFORM 1 FROM circles_app.posts WHERE id = p_post_id AND "circleId" = p_circle_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND post is unavailable for this circle' USING ERRCODE = 'P0001'; END IF;
  END IF;
  UPDATE circles_app.circles SET "pinnedPostId" = p_post_id, "updatedAt" = now()
  WHERE id = p_circle_id AND "pinnedPostId" IS DISTINCT FROM p_post_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'circle.pin', 'circle', p_circle_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'pinnedPostId', p_post_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_membership_approve(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_target_user_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_membership_id integer;
  v_target_role text;
  v_enabled boolean := true;
  v_muted boolean := false;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot approve membership' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  SELECT id, role::text INTO v_membership_id, v_target_role FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND membership was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_target_role <> 'pending' THEN RAISE EXCEPTION 'NATIVE_CONFLICT membership is not pending' USING ERRCODE = 'P0001'; END IF;
  UPDATE circles_app.memberships SET role = 'member', "updatedAt" = now() WHERE id = v_membership_id;
  -- Source-equivalent approval activity: lock recipient, honor both preferences,
  -- suppress self, and preserve the recipient/kind/source idempotency key.
  IF p_target_user_id <> v_actor.source_user_id THEN
    PERFORM 1 FROM circles_app.users WHERE id = p_target_user_id FOR UPDATE;
    SELECT "membershipApprovalsEnabled" INTO v_enabled FROM circles_app."activityPreferences"
    WHERE "recipientId" = p_target_user_id;
    v_enabled := COALESCE(v_enabled, true);
    SELECT muted INTO v_muted FROM circles_app."activityCirclePreferences"
    WHERE "recipientId" = p_target_user_id AND "circleId" = p_circle_id;
    v_muted := COALESCE(v_muted, false);
    IF v_enabled AND NOT v_muted THEN
      INSERT INTO circles_app."activityItems" (
        "recipientId", "actorId", kind, "sourceId", "circleId", "postId"
      ) VALUES (p_target_user_id, v_actor.source_user_id, 'membership_approved', v_membership_id, p_circle_id, NULL)
      ON CONFLICT ("recipientId", kind, "sourceId") DO NOTHING;
    END IF;
  END IF;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'membership.approve', 'membership', p_target_user_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'targetUserId', p_target_user_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_membership_role(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_target_user_id integer, p_role text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_target_role text;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot change membership role' USING ERRCODE = 'P0001'; END IF;
  IF p_role NOT IN ('member', 'moderator') THEN RAISE EXCEPTION 'NATIVE_BAD_REQUEST role is invalid' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role = 'owner';
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner is required' USING ERRCODE = 'P0001'; END IF;
  IF p_target_user_id = v_actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN self role changes are not allowed' USING ERRCODE = 'P0001'; END IF;
  SELECT role::text INTO v_target_role FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND membership was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_target_role IN ('owner', 'pending') THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN owner and pending memberships cannot change role' USING ERRCODE = 'P0001'; END IF;
  UPDATE circles_app.memberships SET role = p_role::circles_app.membership_role, "updatedAt" = now()
  WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'membership.role', 'membership', p_target_user_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'targetUserId', p_target_user_id, 'role', p_role)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_membership_remove(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_target_user_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_actor_role text;
  v_target_role text;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot remove membership' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  SELECT role::text INTO v_actor_role FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id;
  IF v_actor_role IS NULL OR v_actor_role NOT IN ('owner', 'moderator') THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  IF p_target_user_id = v_actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN self removal is not allowed' USING ERRCODE = 'P0001'; END IF;
  SELECT role::text INTO v_target_role FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND membership was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_target_role = 'owner' OR (v_actor_role = 'moderator' AND v_target_role NOT IN ('member', 'pending')) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN member removal is not authorized' USING ERRCODE = 'P0001';
  END IF;
  DELETE FROM circles_app.memberships WHERE "circleId" = p_circle_id AND "userId" = p_target_user_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'membership.remove', 'membership', p_target_user_id::text, p_note,
    jsonb_build_object('circleId', p_circle_id, 'targetUserId', p_target_user_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_moderation_resolve(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_request_id uuid,
  p_request_digest text, p_note text, p_circle_id integer, p_case_id integer, p_decision text
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_case record;
  v_existing record;
  v_status text;
  v_expected_status text;
  -- Source moderation uses String.prototype.trim and a 500-code-point cap.
  v_trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
  v_note text := btrim(p_note, v_trim_chars);
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint);
  IF v_actor.operator_role = 'analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN analyst cannot resolve moderation' USING ERRCODE = 'P0001'; END IF;
  IF p_note IS NULL OR char_length(v_note) > 500 OR p_decision NOT IN ('keep', 'remove') THEN RAISE EXCEPTION 'NATIVE_BAD_REQUEST moderation decision or note is invalid' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.circles WHERE id = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle was not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM 1 FROM circles_app.memberships
  WHERE "circleId" = p_circle_id AND "userId" = v_actor.source_user_id AND role IN ('owner', 'moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle owner or moderator is required' USING ERRCODE = 'P0001'; END IF;
  SELECT * INTO v_case FROM circles_app."moderationCases"
  WHERE id = p_case_id AND "circleId" = p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND moderation case was not found' USING ERRCODE = 'P0001'; END IF;
  -- Self-review is intentionally evaluated before a matching retry/action lookup.
  IF v_case."subjectUserId" = v_actor.source_user_id THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN self review is not allowed' USING ERRCODE = 'P0001';
  END IF;
  SELECT decision, note INTO v_existing FROM circles_app."moderationActions"
  WHERE "caseId" = p_case_id LIMIT 1;
  v_expected_status := CASE WHEN p_decision = 'keep' THEN 'kept' ELSE 'removed' END;
  IF FOUND OR v_case.status <> 'open' THEN
    IF NOT FOUND OR v_case.status <> v_expected_status OR v_existing.decision <> p_decision OR v_existing.note <> v_note THEN
      RAISE EXCEPTION 'NATIVE_CONFLICT moderation case already has a different final decision' USING ERRCODE = 'P0001';
    END IF;
  ELSE
    IF p_decision = 'remove' AND v_case."postId" IS NOT NULL THEN
      -- Bind deletion to both the locked circle and current post. Cascades and the
      -- same-circle pin FK occur inside this transaction just as the source path does.
      DELETE FROM circles_app.posts
      WHERE id = v_case."postId" AND "circleId" = p_circle_id;
    END IF;
    INSERT INTO circles_app."moderationActions" ("caseId", "reviewerId", decision, note)
    VALUES (p_case_id, v_actor.source_user_id, p_decision, v_note);
    UPDATE circles_app."moderationCases"
    SET status = v_expected_status, "resolvedAt" = now()
    WHERE id = p_case_id AND "circleId" = p_circle_id;
  END IF;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'moderation.resolve', 'moderationCase', p_case_id::text, v_note,
    jsonb_build_object('circleId', p_circle_id, 'caseId', p_case_id, 'decision', p_decision)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_stream_force_end(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_request_id uuid,
  p_request_digest text, p_note text, p_stream_id integer
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $$
DECLARE
  v_actor record;
  v_stream record;
  v_host_id integer;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id, p_open_id, p_session_fingerprint);
  IF v_actor.operator_role NOT IN ('owner', 'admin') OR v_actor.source_role <> 'admin' THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN force end requires owner/admin and source platform admin' USING ERRCODE = 'P0001';
  END IF;
  -- Match the mobile host-end/heartbeat lease -> stream lock order, including
  -- historical streams for which the per-host lease row is absent.
  SELECT "hostId" INTO v_host_id FROM circles_app.streams WHERE id = p_stream_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND stream was not found' USING ERRCODE = 'P0001'; END IF;
  INSERT INTO circles_app."activeHostLeases" ("hostId") VALUES (v_host_id)
  ON CONFLICT ("hostId") DO UPDATE SET "hostId" = EXCLUDED."hostId";
  PERFORM 1 FROM circles_app."activeHostLeases" WHERE "hostId" = v_host_id FOR UPDATE;
  SELECT * INTO v_stream FROM circles_app.streams WHERE id = p_stream_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND stream was not found' USING ERRCODE = 'P0001'; END IF;
  IF v_stream."hostId" IS DISTINCT FROM v_host_id THEN
    RAISE EXCEPTION 'NATIVE_CONFLICT stream host changed concurrently' USING ERRCODE = 'P0001';
  END IF;
  IF v_stream.status = 'live' THEN
    UPDATE circles_app.streams SET status = 'ended', "endedAt" = now()
    WHERE id = p_stream_id AND status = 'live';
  END IF;
  -- Do not SELECT signaling payloads; cleanup is safe and convergent even if
  -- a prior force-end already changed the stream lifecycle row.
  DELETE FROM circles_app."liveSignals" WHERE "streamId" = p_stream_id;
  UPDATE circles_app."activeHostLeases"
  SET "streamId" = NULL, "lastHeartbeatAt" = NULL
  WHERE "hostId" = v_stream."hostId" AND "streamId" = p_stream_id;
  PERFORM circles_admin.native_append_audit(
    p_operator_id, v_actor.operator_name, v_actor.operator_role, v_actor.source_user_id,
    p_request_id, p_request_digest, 'stream.forceEnd', 'stream', p_stream_id::text, p_note,
    jsonb_build_object('streamId', p_stream_id)
  );
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_circle_home_read(
  p_operator_id uuid, p_open_id text, p_fingerprint text, p_circle_id integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE v_actor record; v_home jsonb;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_fingerprint);
  IF v_actor.operator_role='analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN home content is restricted'; END IF;
  PERFORM 1 FROM circles_app.memberships WHERE "circleId"=p_circle_id
    AND "userId"=v_actor.source_user_id AND role IN ('owner','moderator');
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN exact circle authority required'; END IF;
  SELECT jsonb_build_object(
    'welcomeMessage', c."welcomeMessage",
    'rules', c.rules,
    -- The FK only proves a post exists. Suppress legacy/corrupt foreign-parent
    -- references exactly as the source Home reader does, without reading post
    -- content or broadening the scoped reader's projection.
    'pinnedPostId', CASE WHEN EXISTS (
      SELECT 1 FROM circles_app.posts p
      WHERE p.id = c."pinnedPostId" AND p."circleId" = c.id
    ) THEN c."pinnedPostId" ELSE NULL END
  ) INTO v_home FROM circles_app.circles c WHERE c.id=p_circle_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND circle unavailable'; END IF;
  RETURN v_home;
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.native_assert_replay(
  p_operator_id uuid,p_open_id text,p_fingerprint text,p_action text,p_target_id integer,p_circle_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE v_actor record; v_role text; v_subject integer;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_fingerprint);
  IF v_actor.operator_role='analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current mutation role required'; END IF;
  IF p_action='profile.correct' THEN
    IF v_actor.operator_role NOT IN ('owner','admin') OR p_target_id=v_actor.source_user_id
      OR EXISTS (SELECT 1 FROM circles_app.users u WHERE u.id=p_target_id AND (u.role='admin'
        OR EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.open_id=u."openId" AND o.status='active')))
      THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN protected profile'; END IF;
    RETURN;
  ELSIF p_action='stream.forceEnd' THEN
    IF v_actor.operator_role NOT IN ('owner','admin') OR v_actor.source_role<>'admin'
      THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current source platform authority required'; END IF;
    RETURN;
  ELSIF p_action NOT IN ('circle.home','circle.pin','membership.approve','membership.role','membership.remove','moderation.resolve') THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST unknown replay action';
  END IF;
  PERFORM 1 FROM circles_app.circles WHERE id=p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN authorized scope unavailable'; END IF;
  SELECT role::text INTO v_role FROM circles_app.memberships WHERE "circleId"=p_circle_id AND "userId"=v_actor.source_user_id;
  IF v_role IS NULL OR v_role NOT IN ('owner','moderator') OR (p_action='membership.role' AND v_role<>'owner')
    THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle authority required'; END IF;
  IF p_action='moderation.resolve' THEN
    SELECT "subjectUserId" INTO v_subject FROM circles_app."moderationCases" WHERE id=p_target_id AND "circleId"=p_circle_id;
    IF NOT FOUND OR v_subject=v_actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current case authority required'; END IF;
  ELSIF p_action IN ('membership.role','membership.remove') AND p_target_id=v_actor.source_user_id THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN self membership action';
  END IF;
END;
$$;

-- Functions were created directly as the sealed NOLOGIN owner.
-- Expose only the eight public action functions to the admin runtime.

REVOKE ALL ON FUNCTION circles_admin.native_require_actor(uuid, text, text) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_append_audit(uuid, text, text, integer, uuid, text, text, text, text, text, jsonb) FROM PUBLIC, circles_admin_runtime;
REVOKE ALL ON FUNCTION circles_admin.native_profile_correct(uuid, text, text, uuid, text, text, integer, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_circle_home(uuid, text, text, uuid, text, text, integer, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_circle_pin(uuid, text, text, uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_membership_approve(uuid, text, text, uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_membership_role(uuid, text, text, uuid, text, text, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_membership_remove(uuid, text, text, uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_moderation_resolve(uuid, text, text, uuid, text, text, integer, integer, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_stream_force_end(uuid, text, text, uuid, text, text, integer) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION circles_admin.native_profile_correct(uuid, text, text, uuid, text, text, integer, text, text, text) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_circle_home(uuid, text, text, uuid, text, text, integer, text, jsonb) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_circle_pin(uuid, text, text, uuid, text, text, integer, integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_membership_approve(uuid, text, text, uuid, text, text, integer, integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_membership_role(uuid, text, text, uuid, text, text, integer, integer, text) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_membership_remove(uuid, text, text, uuid, text, text, integer, integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_moderation_resolve(uuid, text, text, uuid, text, text, integer, integer, text) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_stream_force_end(uuid, text, text, uuid, text, text, integer) TO circles_admin_runtime;

REVOKE ALL ON FUNCTION circles_admin.native_circle_home_read(uuid,text,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION circles_admin.native_assert_replay(uuid,text,text,text,integer,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION circles_admin.native_circle_home_read(uuid,text,text,integer) TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_assert_replay(uuid,text,text,text,integer,integer) TO circles_admin_runtime;

SELECT set_config('role',current_setting('circles_admin.parity_principal'),true);
DO $ownership_cleanup$
BEGIN
  IF current_setting('circles_admin.parity_had_create')='false' THEN
    REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  END IF;
  IF current_setting('circles_admin.parity_had_set')='false' THEN
    IF current_setting('circles_admin.parity_had_member')='true' THEN
      -- PostgreSQL 16 retains the schema owner's ADMIN edge for a role it
      -- created. Preserve only that reviewed edge; cleanup removes temporary
      -- SET/INHERIT capability before the outer transaction can commit.
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I GRANTED BY %I', current_user, current_user);
    ELSE
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I', current_user);
    END IF;
  END IF;
END;
$ownership_cleanup$;
COMMIT;
