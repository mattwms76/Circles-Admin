-- Author: Grok
-- Review-handoff assignment: lets a reviewer hand a case to a named teammate.
-- Apply only to an approved isolated or production migration workflow after
-- 0004; this file is not live SQL.
--
-- The runtime role cannot read circles_app."moderationCases" directly, and the
-- subject rule needs it. So the teammate check lives in a SECURITY DEFINER
-- routine owned by the installer, like review_case_allowed. It answers a single
-- question for a single candidate and returns only the name needed to show the
-- result. It does not grant the candidate anything: an assignment is advisory,
-- and the candidate is re-checked in full (including live session) when she
-- acts on the case.
BEGIN;

CREATE OR REPLACE FUNCTION circles_admin.review_assignee_name(
  p_operator_id uuid, p_circle_id integer, p_case_id integer
) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog AS $$
  SELECT o.name::text
  FROM circles_admin.operators o
  JOIN circles_app.users u ON u."openId" = o.open_id
  JOIN circles_app.memberships m ON m."userId" = u.id
  JOIN circles_app."moderationCases" c ON c."circleId" = m."circleId"
  WHERE o.id = p_operator_id
    AND o.status = 'active'
    AND o.role IN ('owner','admin','moderator')
    AND m."circleId" = p_circle_id
    AND m.role IN ('owner','moderator')
    AND c.id = p_case_id
    AND c.status = 'open'
    AND c."subjectUserId" IS DISTINCT FROM u.id
  LIMIT 1;
$$;
ALTER FUNCTION circles_admin.review_assignee_name(uuid,integer,integer) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.review_assignee_name(uuid,integer,integer)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.review_assignee_name(uuid,integer,integer)
  TO circles_admin_runtime;

COMMIT;
