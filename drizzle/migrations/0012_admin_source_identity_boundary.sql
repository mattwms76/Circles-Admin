-- Author: Grok
-- Admin source identity boundary (audit findings A2 and DB-1).
--
-- A2: the runtime role could read circles_app.users."openId" directly. The admin only ever needs
-- to answer "which source user does this operator map to", so that lookup moves into a
-- SECURITY DEFINER routine that returns the numeric id and nothing else. The runtime role then
-- loses direct read of the column, so a future query that selects it fails closed.
--
-- DB-1 (one of four): review_handoffs.assignee_operator_id had no covering index. This table is
-- created by 0004 on main, so the index is added here rather than editing that migration. The
-- other three uncovered keys are in integration/prepared-security-20261027/008 and are owner-gated
-- prepared artifacts, deliberately not applied through a migration runner.

BEGIN;

CREATE OR REPLACE FUNCTION circles_admin.source_user_id_for_open_id(p_open_id text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
  SELECT u.id
  FROM circles_app.users u
  WHERE u."openId" = p_open_id
  LIMIT 1
$$;

ALTER FUNCTION circles_admin.source_user_id_for_open_id(text) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.source_user_id_for_open_id(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION circles_admin.source_user_id_for_open_id(text)
  TO circles_admin_runtime;

CREATE INDEX IF NOT EXISTS circles_admin_review_handoffs_assignee_operator_idx
  ON circles_admin.review_handoffs (assignee_operator_id);

REVOKE SELECT ("openId") ON circles_app.users FROM circles_admin_runtime;

COMMIT;
