-- Author: Grok
-- Approved G12: assigned work is logout-durable; new self-claims are reclaimable.
-- Apply after 0004, 0009 and 0012 in an approved migration workflow only.
-- Historical origins cannot be reconstructed. The constant default explicitly
-- classifies every existing row (and old-client insert) as legacy, without
-- changing any old identifier, assignee, claimed_at, audit row or installer.
BEGIN;

DO $owner_preflight$
BEGIN
  IF current_user <> 'postgres' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = current_user AND NOT rolsuper AND rolcreaterole AND rolbypassrls
  ) THEN
    RAISE EXCEPTION 'Assignment origin migration requires the non-superuser postgres CREATEROLE BYPASSRLS owner';
  END IF;
END;
$owner_preflight$;

ALTER TABLE circles_admin.review_handoffs
  ADD COLUMN claim_origin text NOT NULL DEFAULT 'legacy'
  CONSTRAINT review_handoffs_claim_origin_check
  CHECK (claim_origin IN ('legacy', 'self', 'assigned'));

-- Runtime cannot inspect the private auth_provider column or provider bindings.
-- This fixed boolean is retention-only, never request authentication authority.
-- Email and live-but-unbound Supabase-tagged sessions do not retain self-claims.
CREATE FUNCTION circles_admin.review_handoff_has_valid_provider_session(
  p_operator_id uuid
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM circles_admin.sessions s
    WHERE s.operator_id = p_operator_id
      AND s.auth_provider = 'supabase'
      AND s.revoked_at IS NULL
      AND s.expires_at > pg_catalog.now()
      AND circles_admin.supabase_session_allowed(s.fingerprint::text)
  );
$$;
ALTER FUNCTION circles_admin.review_handoff_has_valid_provider_session(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.review_handoff_has_valid_provider_session(uuid)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.review_handoff_has_valid_provider_session(uuid)
  TO circles_admin_runtime;

-- Existing owner, FORCE RLS, exact policies, three CASCADE FKs and the runtime
-- SELECT/INSERT/DELETE-only ACL remain unchanged. No UPDATE grant is introduced.
COMMIT;
