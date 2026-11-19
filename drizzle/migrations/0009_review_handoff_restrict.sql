-- Review handoffs must not vanish silently.
--
-- PREREQUISITE: 0004_admin_review_handoffs.sql.
--
-- 0004 created the three foreign keys with ON DELETE CASCADE, so deleting a
-- source case, a source circle or an operator quietly erased the record of who
-- had claimed a case. RESTRICT makes that an explicit, reviewable step: the
-- handoff must be released first (the console's "release" action), and the
-- claim/release history stays in the immutable audit log.
--
-- WARNING (needs the mobile owner's sign-off before a real database): the
-- source-side keys point at circles_app."moderationCases" and circles_app.circles.
-- With RESTRICT, the mobile app can no longer delete a case or circle that has
-- a live handoff row (including through account-deletion cascades) until the
-- handoff is released. Do NOT apply to a real database until that is accepted.
BEGIN;
DO $handoff_restrict$
DECLARE
  v_fk record;
BEGIN
  IF to_regclass('circles_admin.review_handoffs') IS NULL THEN
    RAISE EXCEPTION 'circles_admin.review_handoffs is missing; apply 0004 first';
  END IF;
  FOR v_fk IN
    SELECT con.conname, a.attname, con.confrelid::regclass::text AS target, con.confdeltype
      FROM pg_catalog.pg_constraint con
      JOIN pg_catalog.pg_attribute a
        ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
     WHERE con.conrelid = 'circles_admin.review_handoffs'::regclass
       AND con.contype = 'f'
       AND a.attname IN ('case_id', 'circle_id', 'assignee_operator_id')
  LOOP
    IF v_fk.confdeltype <> 'r' THEN
      EXECUTE format('ALTER TABLE circles_admin.review_handoffs DROP CONSTRAINT %I', v_fk.conname);
      EXECUTE format(
        'ALTER TABLE circles_admin.review_handoffs ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES %s(id) ON DELETE RESTRICT',
        v_fk.conname, v_fk.attname, v_fk.target
      );
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_catalog.pg_constraint
       WHERE conrelid = 'circles_admin.review_handoffs'::regclass
         AND contype = 'f' AND confdeltype = 'r') <> 3 THEN
    RAISE EXCEPTION 'review_handoffs must have exactly three RESTRICT foreign keys';
  END IF;
END;
$handoff_restrict$;
COMMIT;
