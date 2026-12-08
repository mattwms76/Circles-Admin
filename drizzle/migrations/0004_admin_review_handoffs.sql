-- Author: Grok
-- Prepared review-handoff workset storage. Apply only to an approved isolated or
-- production migration workflow after 0001-0003; this file is not live SQL.
--
-- The table holds an advisory claim only. It has no notes, source content,
-- source subject, OpenID, provider identity, or final-decision capability.
BEGIN;

CREATE TABLE IF NOT EXISTS circles_admin.review_handoffs (
  case_id integer PRIMARY KEY
    REFERENCES circles_app."moderationCases"(id) ON DELETE CASCADE,
  circle_id integer NOT NULL
    REFERENCES circles_app.circles(id) ON DELETE CASCADE,
  assignee_operator_id uuid NOT NULL
    REFERENCES circles_admin.operators(id) ON DELETE CASCADE,
  claimed_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS circles_admin_review_handoffs_circle_claimed_idx
  ON circles_admin.review_handoffs (circle_id, claimed_at DESC, case_id DESC);

-- Keep the control-plane schema inaccessible to API roles. The dedicated
-- runtime keeps only the table operations used by the bounded claim/release
-- implementation; the sealed native executor receives no handoff authority.
REVOKE ALL ON SCHEMA circles_admin FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON TABLE circles_admin.review_handoffs
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_runtime,
       circles_admin_native_executor;
GRANT SELECT, INSERT, DELETE ON TABLE circles_admin.review_handoffs
  TO circles_admin_runtime;

ALTER TABLE circles_admin.review_handoffs ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.review_handoffs FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS circles_admin_review_handoffs_runtime_select
  ON circles_admin.review_handoffs;
DROP POLICY IF EXISTS circles_admin_review_handoffs_runtime_insert
  ON circles_admin.review_handoffs;
DROP POLICY IF EXISTS circles_admin_review_handoffs_runtime_delete
  ON circles_admin.review_handoffs;

CREATE POLICY circles_admin_review_handoffs_runtime_select
  ON circles_admin.review_handoffs
  FOR SELECT TO circles_admin_runtime
  USING (true);
CREATE POLICY circles_admin_review_handoffs_runtime_insert
  ON circles_admin.review_handoffs
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (true);
CREATE POLICY circles_admin_review_handoffs_runtime_delete
  ON circles_admin.review_handoffs
  FOR DELETE TO circles_admin_runtime
  USING (true);

-- The existing admin runtime intentionally cannot read subjectUserId. Expose
-- only a fixed actor/session/circle/case eligibility boolean, never that identity.
-- This routine is owned by the installer, NOT the sealed native executor.
CREATE OR REPLACE FUNCTION circles_admin.review_case_allowed(
  p_operator_id uuid, p_open_id text, p_fingerprint text,
  p_circle_id integer, p_case_id integer
) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
    FROM circles_admin.operators o
    JOIN circles_admin.sessions s ON s.operator_id = o.id
    JOIN circles_app.users u ON u."openId" = o.open_id
    JOIN circles_app.memberships m ON m."userId" = u.id
    JOIN circles_app."moderationCases" c ON c."circleId" = m."circleId"
    WHERE o.id = p_operator_id AND o.open_id = p_open_id
      AND o.status = 'active' AND o.role IN ('owner','admin','moderator')
      AND s.fingerprint = p_fingerprint AND s.revoked_at IS NULL
      AND s.expires_at > now()
      AND circles_admin.supabase_session_allowed(s.fingerprint)
      AND m."circleId" = p_circle_id AND m.role IN ('owner','moderator')
      AND c.id = p_case_id AND c.status = 'open'
      AND c."subjectUserId" IS DISTINCT FROM u.id
  );
$$;
ALTER FUNCTION circles_admin.review_case_allowed(uuid,text,text,integer,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.review_case_allowed(uuid,text,text,integer,integer)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.review_case_allowed(uuid,text,text,integer,integer)
  TO circles_admin_runtime;

COMMIT;
