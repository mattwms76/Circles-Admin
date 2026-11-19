-- Age-space read grants for the admin runtime role (additive).
--
-- PREREQUISITE: the mobile database must already have circles_app.profiles."ageSpace"
-- and circles_app.circles."ageSpace" (see integration/proposed-mobile-age-space.sql).
-- Do not run this against a real database until the mobile owner has confirmed
-- the column names; the DO block below fails the transaction if they are absent.
--
-- The runtime role gets SELECT on exactly these two columns. It receives NO
-- grant on any protected identity column (reports.reporterId, follows.*,
-- reactions/bookmarks/liveViewers/liveChat userId, comments.authorId,
-- moderationCases.subjectUserId); the console does not need them.
BEGIN;
DO $age_space_preflight$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'circles_admin_runtime') THEN
    RAISE EXCEPTION 'circles_admin_runtime is not installed';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute a
        JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'circles_app' AND c.relname IN ('profiles', 'circles')
         AND a.attname = 'ageSpace' AND NOT a.attisdropped) <> 2 THEN
    RAISE EXCEPTION 'circles_app.profiles and circles_app.circles must both have an "ageSpace" column';
  END IF;
END;
$age_space_preflight$;
GRANT SELECT ("ageSpace") ON circles_app.profiles TO circles_admin_runtime;
GRANT SELECT ("ageSpace") ON circles_app.circles TO circles_admin_runtime;
COMMIT;
