-- Author: Grok
-- Shared saved views. Apply only to the approved isolated or production
-- migration workflow after 0001-0007; this file is not live SQL.
--
-- A saved view is a navigation hint: a table, a query string, a scope id and a
-- page size. It never grants access to anything. Loading one still goes through
-- the normal source page request, which re-authorizes against the *viewing*
-- operator's role and the current source policies. The author's role is stored
-- for display only and must never widen what another operator can read.
BEGIN;

CREATE TABLE IF NOT EXISTS circles_admin.saved_views (
  id uuid PRIMARY KEY,
  owner_operator_id uuid NOT NULL
    REFERENCES circles_admin.operators(id) ON DELETE CASCADE,
  name varchar(60) NOT NULL,
  table_name varchar(64) NOT NULL,
  query varchar(128) NOT NULL DEFAULT '',
  scope varchar(10) NOT NULL DEFAULT '',
  page_limit integer NOT NULL DEFAULT 25
    CHECK (page_limit BETWEEN 1 AND 50),
  shared boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- One operator cannot save two views with the same name; that is the one
  -- thing that makes a list unusable.
  UNIQUE (owner_operator_id, name)
);

CREATE INDEX IF NOT EXISTS circles_admin_saved_views_shared_idx
  ON circles_admin.saved_views (shared, updated_at DESC)
  WHERE shared;

CREATE INDEX IF NOT EXISTS circles_admin_saved_views_owner_idx
  ON circles_admin.saved_views (owner_operator_id, updated_at DESC);

REVOKE ALL ON TABLE circles_admin.saved_views
  FROM PUBLIC, anon, authenticated, service_role,
       circles_admin_runtime, circles_admin_native_executor;

-- The runtime may read its own views and shared ones, and may write only rows
-- it owns. The RLS policy below is the enforcement point; the column grants
-- keep the shape fixed.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE circles_admin.saved_views
  TO circles_admin_runtime;

ALTER TABLE circles_admin.saved_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.saved_views FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS circles_admin_saved_views_runtime_read ON circles_admin.saved_views;
DROP POLICY IF EXISTS circles_admin_saved_views_runtime_write ON circles_admin.saved_views;
DROP POLICY IF EXISTS circles_admin_saved_views_runtime_update ON circles_admin.saved_views;
DROP POLICY IF EXISTS circles_admin_saved_views_runtime_delete ON circles_admin.saved_views;

-- Read: shared, or owned. This is the only place "shared" is interpreted, so a
-- future query cannot accidentally widen it.
CREATE POLICY circles_admin_saved_views_runtime_read
  ON circles_admin.saved_views
  FOR SELECT TO circles_admin_runtime
  USING (
    shared = true
    OR owner_operator_id = NULLIF(
         pg_catalog.current_setting('circles_admin.operator_id', true), ''
       )::uuid
  );

CREATE POLICY circles_admin_saved_views_runtime_write
  ON circles_admin.saved_views
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (
    owner_operator_id = NULLIF(
      pg_catalog.current_setting('circles_admin.operator_id', true), ''
    )::uuid
  );

CREATE POLICY circles_admin_saved_views_runtime_update
  ON circles_admin.saved_views
  FOR UPDATE TO circles_admin_runtime
  USING (
    owner_operator_id = NULLIF(
      pg_catalog.current_setting('circles_admin.operator_id', true), ''
    )::uuid
  )
  WITH CHECK (
    owner_operator_id = NULLIF(
      pg_catalog.current_setting('circles_admin.operator_id', true), ''
    )::uuid
  );

CREATE POLICY circles_admin_saved_views_runtime_delete
  ON circles_admin.saved_views
  FOR DELETE TO circles_admin_runtime
  USING (
    owner_operator_id = NULLIF(
      pg_catalog.current_setting('circles_admin.operator_id', true), ''
    )::uuid
  );

COMMIT;
