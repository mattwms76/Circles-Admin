-- Author: Grok
-- Follow-up to 0014 for the Supabase performance advisor:
--   * auth_rls_initplan: the workflow policies read the bound operator with
--     current_setting(); wrapping the call in a scalar subquery makes Postgres evaluate
--     it once per statement instead of once per row. The value is constant for a
--     transaction, so the meaning of every policy is unchanged.
--   * unindexed_foreign_keys: the author/reviewer/creator columns reference
--     circles_admin.operators with ON DELETE RESTRICT, so deleting or updating an
--     operator scans each of these tables unless the column is indexed.
--
-- Apply after 0014, as the schema owner. Safe to run more than once. This file
-- is not live SQL and is never applied by the application.
BEGIN;

DO $owner_preflight$
BEGIN
  IF current_user <> 'postgres' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = current_user AND NOT rolsuper AND rolcreaterole AND rolbypassrls
  ) THEN
    RAISE EXCEPTION 'Workflow follow-up migration requires the non-superuser postgres CREATEROLE BYPASSRLS owner';
  END IF;
  IF to_regclass('circles_admin.operator_notes') IS NULL
     OR to_regclass('circles_admin.operator_preferences') IS NULL THEN
    RAISE EXCEPTION 'Workflow follow-up migration requires 0014 to be applied first';
  END IF;
END;
$owner_preflight$;

ALTER POLICY circles_admin_operator_notes_insert ON circles_admin.operator_notes
  WITH CHECK (
    author_operator_id = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator'])
  );

ALTER POLICY circles_admin_reason_templates_insert ON circles_admin.reason_templates
  WITH CHECK (
    created_by = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner','admin'])
  );

ALTER POLICY circles_admin_appeal_reviews_insert ON circles_admin.appeal_reviews
  WITH CHECK (
    reviewer_operator_id = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator'])
  );

ALTER POLICY circles_admin_watchlist_terms_insert ON circles_admin.watchlist_terms
  WITH CHECK (
    created_by = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner','admin'])
  );

ALTER POLICY circles_admin_announcements_insert ON circles_admin.announcements
  WITH CHECK (
    created_by = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner'])
  );

ALTER POLICY circles_admin_operator_preferences_select ON circles_admin.operator_preferences
  USING (operator_id = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid);

ALTER POLICY circles_admin_operator_preferences_insert ON circles_admin.operator_preferences
  WITH CHECK (operator_id = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid);

ALTER POLICY circles_admin_operator_preferences_update ON circles_admin.operator_preferences
  USING (operator_id = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid)
  WITH CHECK (operator_id = NULLIF((SELECT pg_catalog.current_setting('circles_admin.operator_id', true)), '')::uuid);

CREATE INDEX IF NOT EXISTS circles_admin_operator_notes_author_idx
  ON circles_admin.operator_notes (author_operator_id);
CREATE INDEX IF NOT EXISTS circles_admin_reason_templates_created_by_idx
  ON circles_admin.reason_templates (created_by);
CREATE INDEX IF NOT EXISTS circles_admin_appeal_reviews_reviewer_idx
  ON circles_admin.appeal_reviews (reviewer_operator_id);
CREATE INDEX IF NOT EXISTS circles_admin_watchlist_terms_created_by_idx
  ON circles_admin.watchlist_terms (created_by);
CREATE INDEX IF NOT EXISTS circles_admin_announcements_created_by_idx
  ON circles_admin.announcements (created_by);

COMMIT;
