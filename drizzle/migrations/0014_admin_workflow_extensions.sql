-- Author: Grok
-- Admin workflow extensions: operator notes, decision reasons, appeal reviews,
-- watchlist terms, announcements and per-operator preferences.
--
-- Apply only to an approved isolated or production migration workflow after
-- 0001-0013; this file is not live SQL and is never applied by the application.
--
-- Design rules, shared with 0004 and 0008:
--   * every table is FORCE ROW LEVEL SECURITY, so the owner and any future role
--     change cannot read around a policy by accident;
--   * the runtime role receives only the table operations the service uses, and
--     history tables (notes, appeal reviews) are append-only: no UPDATE or DELETE
--     grant, plus a trigger that refuses them for any other role;
--   * who may write is decided in the database, from the operator bound to the
--     transaction by `circles_admin.operator_id`, not only in application code;
--   * nothing here reads or writes circles_app source tables.
BEGIN;

DO $owner_preflight$
BEGIN
  IF current_user <> 'postgres' OR NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_roles
    WHERE rolname = current_user AND NOT rolsuper AND rolcreaterole AND rolbypassrls
  ) THEN
    RAISE EXCEPTION 'Workflow extensions migration requires the non-superuser postgres CREATEROLE BYPASSRLS owner';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'circles_admin' AND c.relname = 'operators'
  ) THEN
    RAISE EXCEPTION 'Workflow extensions migration requires the circles_admin schema from 0001';
  END IF;
END;
$owner_preflight$;

-- Which operator the transaction is bound to, and whether that operator is
-- currently active in one of the named roles. SECURITY DEFINER with a fixed
-- search_path so a policy can ask the question without the runtime role
-- needing to read operators itself.
CREATE OR REPLACE FUNCTION circles_admin.workflow_operator_has_role(p_roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1 FROM circles_admin.operators o
    WHERE o.id = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid
      AND o.status = 'active'
      AND o.role = ANY (p_roles)
  );
$$;
ALTER FUNCTION circles_admin.workflow_operator_has_role(text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.workflow_operator_has_role(text[])
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_native_executor;
GRANT EXECUTE ON FUNCTION circles_admin.workflow_operator_has_role(text[])
  TO circles_admin_runtime;

CREATE OR REPLACE FUNCTION circles_admin.reject_workflow_mutation()
RETURNS trigger LANGUAGE plpgsql
SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;

-- ---------------------------------------------------------------------------
-- Operator notes: append-only context a reviewer leaves for the next one.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circles_admin.operator_notes (
  id uuid PRIMARY KEY,
  subject_kind varchar(16) NOT NULL
    CHECK (subject_kind IN ('user', 'circle', 'post', 'report')),
  subject_id varchar(10) NOT NULL CHECK (subject_id ~ '^[1-9][0-9]{0,9}$'),
  body varchar(1000) NOT NULL CHECK (btrim(body) <> ''),
  author_operator_id uuid NOT NULL
    REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS circles_admin_operator_notes_subject_idx
  ON circles_admin.operator_notes (subject_kind, subject_id, created_at DESC, id DESC);

-- ---------------------------------------------------------------------------
-- Decision reasons: reusable wording for removals, dismissals and so on.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circles_admin.reason_templates (
  id uuid PRIMARY KEY,
  kind varchar(16) NOT NULL
    CHECK (kind IN ('removal', 'dismissal', 'suspension', 'restoration')),
  title varchar(60) NOT NULL CHECK (btrim(title) <> ''),
  body varchar(400) NOT NULL CHECK (btrim(body) <> ''),
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL
    REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, title)
);

-- ---------------------------------------------------------------------------
-- Appeal reviews: append-only second-reviewer opinions on a held removal. One
-- opinion per operator per post, so nobody can confirm their own stance.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circles_admin.appeal_reviews (
  id uuid PRIMARY KEY,
  post_id varchar(10) NOT NULL CHECK (post_id ~ '^[1-9][0-9]{0,9}$'),
  reviewer_operator_id uuid NOT NULL
    REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  stance varchar(16) NOT NULL CHECK (stance IN ('restore', 'keep', 'need_info')),
  note varchar(500) NOT NULL CHECK (btrim(note) <> ''),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_id, reviewer_operator_id)
);
CREATE INDEX IF NOT EXISTS circles_admin_appeal_reviews_post_idx
  ON circles_admin.appeal_reviews (post_id, created_at, id);

-- ---------------------------------------------------------------------------
-- Watchlist: literal terms that flag content for a human to look at. Never a
-- pattern, never an automatic removal.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circles_admin.watchlist_terms (
  id uuid PRIMARY KEY,
  term varchar(64) NOT NULL
    CHECK (char_length(term) >= 2 AND term = lower(btrim(term))),
  whole_word boolean NOT NULL DEFAULT true,
  active boolean NOT NULL DEFAULT true,
  created_by uuid NOT NULL
    REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (term)
);

-- ---------------------------------------------------------------------------
-- Announcements: owner-written notices the mobile app may display.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circles_admin.announcements (
  id uuid PRIMARY KEY,
  title varchar(80) NOT NULL CHECK (btrim(title) <> ''),
  body varchar(500) NOT NULL CHECK (btrim(body) <> ''),
  severity varchar(10) NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  withdrawn_at timestamptz,
  created_by uuid NOT NULL
    REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at AND ends_at <= starts_at + interval '90 days')
);
CREATE INDEX IF NOT EXISTS circles_admin_announcements_window_idx
  ON circles_admin.announcements (starts_at DESC)
  WHERE withdrawn_at IS NULL;

-- ---------------------------------------------------------------------------
-- Preferences: one private row per operator. Never grants access to anything.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS circles_admin.operator_preferences (
  operator_id uuid PRIMARY KEY
    REFERENCES circles_admin.operators(id) ON DELETE CASCADE,
  prefs jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK (jsonb_typeof(prefs) = 'object' AND pg_catalog.octet_length(prefs::text) <= 2048),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Triggers.
DROP TRIGGER IF EXISTS operator_notes_append_only ON circles_admin.operator_notes;
CREATE TRIGGER operator_notes_append_only
  BEFORE UPDATE OR DELETE ON circles_admin.operator_notes
  FOR EACH ROW EXECUTE FUNCTION circles_admin.reject_workflow_mutation();
DROP TRIGGER IF EXISTS appeal_reviews_append_only ON circles_admin.appeal_reviews;
CREATE TRIGGER appeal_reviews_append_only
  BEFORE UPDATE OR DELETE ON circles_admin.appeal_reviews
  FOR EACH ROW EXECUTE FUNCTION circles_admin.reject_workflow_mutation();
DROP TRIGGER IF EXISTS reason_templates_touch ON circles_admin.reason_templates;
CREATE TRIGGER reason_templates_touch
  BEFORE UPDATE ON circles_admin.reason_templates
  FOR EACH ROW EXECUTE FUNCTION circles_admin.touch_updated_at();
DROP TRIGGER IF EXISTS watchlist_terms_touch ON circles_admin.watchlist_terms;
CREATE TRIGGER watchlist_terms_touch
  BEFORE UPDATE ON circles_admin.watchlist_terms
  FOR EACH ROW EXECUTE FUNCTION circles_admin.touch_updated_at();
DROP TRIGGER IF EXISTS operator_preferences_touch ON circles_admin.operator_preferences;
CREATE TRIGGER operator_preferences_touch
  BEFORE UPDATE ON circles_admin.operator_preferences
  FOR EACH ROW EXECUTE FUNCTION circles_admin.touch_updated_at();

-- Privileges: start from nothing, then grant exactly what the service uses.
REVOKE ALL ON TABLE
  circles_admin.operator_notes,
  circles_admin.reason_templates,
  circles_admin.appeal_reviews,
  circles_admin.watchlist_terms,
  circles_admin.announcements,
  circles_admin.operator_preferences
  FROM PUBLIC, anon, authenticated, service_role,
       circles_admin_runtime, circles_admin_native_executor;

GRANT SELECT, INSERT ON TABLE circles_admin.operator_notes TO circles_admin_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE circles_admin.reason_templates TO circles_admin_runtime;
GRANT SELECT, INSERT ON TABLE circles_admin.appeal_reviews TO circles_admin_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE circles_admin.watchlist_terms TO circles_admin_runtime;
GRANT SELECT, INSERT ON TABLE circles_admin.announcements TO circles_admin_runtime;
GRANT UPDATE (withdrawn_at) ON TABLE circles_admin.announcements TO circles_admin_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE circles_admin.operator_preferences TO circles_admin_runtime;

ALTER TABLE circles_admin.operator_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.operator_notes FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.reason_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.reason_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.appeal_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.appeal_reviews FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.watchlist_terms ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.watchlist_terms FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.announcements FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.operator_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.operator_preferences FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS circles_admin_operator_notes_select ON circles_admin.operator_notes;
DROP POLICY IF EXISTS circles_admin_operator_notes_insert ON circles_admin.operator_notes;
DROP POLICY IF EXISTS circles_admin_reason_templates_select ON circles_admin.reason_templates;
DROP POLICY IF EXISTS circles_admin_reason_templates_insert ON circles_admin.reason_templates;
DROP POLICY IF EXISTS circles_admin_reason_templates_update ON circles_admin.reason_templates;
DROP POLICY IF EXISTS circles_admin_appeal_reviews_select ON circles_admin.appeal_reviews;
DROP POLICY IF EXISTS circles_admin_appeal_reviews_insert ON circles_admin.appeal_reviews;
DROP POLICY IF EXISTS circles_admin_watchlist_terms_select ON circles_admin.watchlist_terms;
DROP POLICY IF EXISTS circles_admin_watchlist_terms_insert ON circles_admin.watchlist_terms;
DROP POLICY IF EXISTS circles_admin_watchlist_terms_update ON circles_admin.watchlist_terms;
DROP POLICY IF EXISTS circles_admin_watchlist_terms_delete ON circles_admin.watchlist_terms;
DROP POLICY IF EXISTS circles_admin_announcements_select ON circles_admin.announcements;
DROP POLICY IF EXISTS circles_admin_announcements_insert ON circles_admin.announcements;
DROP POLICY IF EXISTS circles_admin_announcements_update ON circles_admin.announcements;
DROP POLICY IF EXISTS circles_admin_operator_preferences_select ON circles_admin.operator_preferences;
DROP POLICY IF EXISTS circles_admin_operator_preferences_insert ON circles_admin.operator_preferences;
DROP POLICY IF EXISTS circles_admin_operator_preferences_update ON circles_admin.operator_preferences;

-- Notes: any active operator reads; owner, admin and moderator write as themselves.
CREATE POLICY circles_admin_operator_notes_select ON circles_admin.operator_notes
  FOR SELECT TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator','analyst']));
CREATE POLICY circles_admin_operator_notes_insert ON circles_admin.operator_notes
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (
    author_operator_id = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator'])
  );

-- Reasons: any active operator reads; only owner and admin manage.
CREATE POLICY circles_admin_reason_templates_select ON circles_admin.reason_templates
  FOR SELECT TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator','analyst']));
CREATE POLICY circles_admin_reason_templates_insert ON circles_admin.reason_templates
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (
    created_by = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner','admin'])
  );
CREATE POLICY circles_admin_reason_templates_update ON circles_admin.reason_templates
  FOR UPDATE TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner','admin']))
  WITH CHECK (circles_admin.workflow_operator_has_role(ARRAY['owner','admin']));

-- Appeal reviews: owner, admin and moderator read and write as themselves.
CREATE POLICY circles_admin_appeal_reviews_select ON circles_admin.appeal_reviews
  FOR SELECT TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator']));
CREATE POLICY circles_admin_appeal_reviews_insert ON circles_admin.appeal_reviews
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (
    reviewer_operator_id = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator'])
  );

-- Watchlist: any active operator reads (highlighting); owner and admin manage.
CREATE POLICY circles_admin_watchlist_terms_select ON circles_admin.watchlist_terms
  FOR SELECT TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator','analyst']));
CREATE POLICY circles_admin_watchlist_terms_insert ON circles_admin.watchlist_terms
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (
    created_by = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner','admin'])
  );
CREATE POLICY circles_admin_watchlist_terms_update ON circles_admin.watchlist_terms
  FOR UPDATE TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner','admin']))
  WITH CHECK (circles_admin.workflow_operator_has_role(ARRAY['owner','admin']));
CREATE POLICY circles_admin_watchlist_terms_delete ON circles_admin.watchlist_terms
  FOR DELETE TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner','admin']));

-- Announcements: any active operator reads; only the owner writes or withdraws.
CREATE POLICY circles_admin_announcements_select ON circles_admin.announcements
  FOR SELECT TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner','admin','moderator','analyst']));
CREATE POLICY circles_admin_announcements_insert ON circles_admin.announcements
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (
    created_by = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid
    AND circles_admin.workflow_operator_has_role(ARRAY['owner'])
  );
CREATE POLICY circles_admin_announcements_update ON circles_admin.announcements
  FOR UPDATE TO circles_admin_runtime
  USING (circles_admin.workflow_operator_has_role(ARRAY['owner']))
  WITH CHECK (circles_admin.workflow_operator_has_role(ARRAY['owner']));

-- Preferences: strictly one's own row.
CREATE POLICY circles_admin_operator_preferences_select ON circles_admin.operator_preferences
  FOR SELECT TO circles_admin_runtime
  USING (operator_id = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid);
CREATE POLICY circles_admin_operator_preferences_insert ON circles_admin.operator_preferences
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (operator_id = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid);
CREATE POLICY circles_admin_operator_preferences_update ON circles_admin.operator_preferences
  FOR UPDATE TO circles_admin_runtime
  USING (operator_id = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid)
  WITH CHECK (operator_id = NULLIF(pg_catalog.current_setting('circles_admin.operator_id', true), '')::uuid);

-- The mobile app reads active announcements through one fixed function, like the
-- feature-settings reader. It returns only fields meant for display, at most three
-- notices, and grants the app role no table access.
CREATE OR REPLACE FUNCTION circles_admin.read_active_announcements()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, circles_admin AS $$
  SELECT COALESCE(
    pg_catalog.jsonb_agg(
      pg_catalog.jsonb_build_object(
        'id', a.id,
        'title', a.title,
        'body', a.body,
        'severity', a.severity,
        'startsAt', a.starts_at,
        'endsAt', a.ends_at
      ) ORDER BY a.starts_at DESC, a.id
    ),
    '[]'::jsonb
  )
  FROM (
    SELECT id, title, body, severity, starts_at, ends_at
    FROM circles_admin.announcements
    WHERE withdrawn_at IS NULL
      AND starts_at <= pg_catalog.now()
      AND ends_at > pg_catalog.now()
    ORDER BY starts_at DESC, id
    LIMIT 3
  ) a;
$$;
ALTER FUNCTION circles_admin.read_active_announcements() OWNER TO postgres;
REVOKE ALL ON FUNCTION circles_admin.read_active_announcements()
  FROM PUBLIC, anon, authenticated, service_role,
       circles_admin_runtime, circles_admin_native_executor;
DO $reader_grant$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'circles_app_runtime') THEN
    GRANT USAGE ON SCHEMA circles_admin TO circles_app_runtime;
    GRANT EXECUTE ON FUNCTION circles_admin.read_active_announcements() TO circles_app_runtime;
  END IF;
END;
$reader_grant$;

COMMIT;
