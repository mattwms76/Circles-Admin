-- Runtime-role boundary preflight. The reviewed installer flattens this wrapper
-- into its one outer transaction and places it before 0001 and every grant.
-- It never repairs retained roles, memberships, or credentials: a dirty existing
-- runtime principal requires manual schema-owner remediation.
BEGIN;

DO $runtime_boundary_preflight$
DECLARE
  v_runtime pg_catalog.pg_roles%ROWTYPE;
  v_schema_owner oid;
  v_member record;
BEGIN
  SELECT admin_schema.nspowner
    INTO v_schema_owner
    FROM pg_catalog.pg_namespace AS admin_schema
   WHERE admin_schema.nspname = 'circles_admin';

  SELECT *
    INTO v_runtime
    FROM pg_catalog.pg_roles
   WHERE rolname = 'circles_admin_runtime';

  -- Absence is the only bootstrap state. The existing grants artifact creates a
  -- new role later in the same outer transaction with PostgreSQL 16/17's sealed
  -- creator edge; this preflight must not create or mutate a role itself.
  IF NOT FOUND THEN
    RETURN;
  END IF;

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

  -- PostgreSQL 16/17 may retain exactly one direct creator ADMIN edge. It is
  -- accepted only for the current circles_admin schema owner and only when it
  -- cannot INHERIT or SET the LOGIN runtime role. A missing schema owner means
  -- no retained membership can be verified at this pre-schema boundary.
  FOR v_member IN
    SELECT membership.*
      FROM pg_catalog.pg_auth_members AS membership
     WHERE membership.roleid = v_runtime.oid
  LOOP
    IF v_schema_owner IS NULL
       OR v_member.member <> v_schema_owner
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
$runtime_boundary_preflight$;

COMMIT;
