BEGIN;

-- The console may see whether a removed post has a source appeal, and only that.
-- The function returns one status word. It does not return the author, the
-- appeal text, or who decided it, and it does not decide the appeal.
CREATE OR REPLACE FUNCTION circles_admin.read_post_appeal_status(p_post_id integer)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, circles_app
AS $$
  SELECT a.status
    FROM circles_app."moderationAppeals" AS a
    JOIN circles_app."moderationCases" AS c ON c.id = a."caseId"
   WHERE c."postId" = p_post_id
     AND a.status IN ('pending', 'upheld', 'overturned')
   ORDER BY a."createdAt" DESC, a.id DESC
   LIMIT 1;
$$;

ALTER FUNCTION circles_admin.read_post_appeal_status(integer) OWNER TO postgres;

REVOKE ALL ON FUNCTION circles_admin.read_post_appeal_status(integer)
  FROM PUBLIC, anon, authenticated, service_role,
       circles_app_runtime, circles_admin_native_executor;

GRANT EXECUTE ON FUNCTION circles_admin.read_post_appeal_status(integer)
  TO circles_admin_runtime;

COMMIT;
