-- Immutable evidence archive for moderation removals.
--
-- moderation.resolve with decision "remove" permanently deletes the source post
-- and its comments/reactions. The console now copies the post and case summary
-- here, in the same transaction, BEFORE the removal runs; if this insert fails
-- the removal does not happen. Rows can never be updated or deleted.
--
-- There is deliberately NO foreign key into circles_app, so the archive survives
-- deletion of the post, case, circle or user. It stores only what the runtime
-- role may already read: no media URL, no reporter identity.
-- Retention/erasure (e.g. a legal erasure request) must be a reviewed, owner-run
-- maintenance step, not an application action.
BEGIN;
CREATE TABLE IF NOT EXISTS circles_admin.moderation_evidence_archive (
  id uuid PRIMARY KEY,
  request_id uuid NOT NULL,
  actor_operator_id uuid NOT NULL REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  case_id integer NOT NULL,
  circle_id integer NOT NULL,
  post_id integer NOT NULL,
  post_author_id integer NOT NULL,
  post_text text NOT NULL,
  post_media_type text,
  post_created_at timestamptz,
  post_updated_at timestamptz,
  case_report_count integer NOT NULL,
  case_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  decision_note text NOT NULL,
  snapshot_digest char(64) NOT NULL CHECK (snapshot_digest ~ '^[a-f0-9]{64}$'),
  archived_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_operator_id, request_id)
);
CREATE INDEX IF NOT EXISTS circles_admin_moderation_archive_case_idx
  ON circles_admin.moderation_evidence_archive (case_id, archived_at DESC);

CREATE OR REPLACE FUNCTION circles_admin.reject_moderation_archive_mutation()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, circles_admin AS $$
BEGIN
  RAISE EXCEPTION 'circles_admin.moderation_evidence_archive is immutable';
END;
$$;
REVOKE ALL ON FUNCTION circles_admin.reject_moderation_archive_mutation() FROM PUBLIC;
DROP TRIGGER IF EXISTS circles_admin_moderation_archive_immutable
  ON circles_admin.moderation_evidence_archive;
CREATE TRIGGER circles_admin_moderation_archive_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON circles_admin.moderation_evidence_archive
  FOR EACH STATEMENT EXECUTE FUNCTION circles_admin.reject_moderation_archive_mutation();

REVOKE ALL ON TABLE circles_admin.moderation_evidence_archive
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_runtime;
GRANT SELECT, INSERT ON TABLE circles_admin.moderation_evidence_archive
  TO circles_admin_runtime;
ALTER TABLE circles_admin.moderation_evidence_archive ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.moderation_evidence_archive FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS circles_admin_moderation_archive_runtime_select
  ON circles_admin.moderation_evidence_archive;
DROP POLICY IF EXISTS circles_admin_moderation_archive_runtime_insert
  ON circles_admin.moderation_evidence_archive;
CREATE POLICY circles_admin_moderation_archive_runtime_select
  ON circles_admin.moderation_evidence_archive
  FOR SELECT TO circles_admin_runtime USING (true);
CREATE POLICY circles_admin_moderation_archive_runtime_insert
  ON circles_admin.moderation_evidence_archive
  FOR INSERT TO circles_admin_runtime WITH CHECK (true);
COMMIT;
