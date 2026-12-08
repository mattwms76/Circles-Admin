-- Author: Grok
-- Circles standalone admin plane v1. Additive only; do not run against production
-- until the activation runbook has been completed with the dedicated admin role.
BEGIN;

CREATE SCHEMA IF NOT EXISTS circles_admin;
REVOKE ALL ON SCHEMA circles_admin FROM PUBLIC;

CREATE TABLE IF NOT EXISTS circles_admin.operators (
  id uuid PRIMARY KEY,
  name varchar(120) NOT NULL,
  email varchar(320) NOT NULL,
  open_id varchar(128) NOT NULL UNIQUE,
  role varchar(16) NOT NULL CHECK (role IN ('owner', 'admin', 'moderator', 'analyst')),
  status varchar(16) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  last_active_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (btrim(name) <> ''),
  CHECK (position('@' in email) > 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS circles_admin_one_active_owner
  ON circles_admin.operators (role) WHERE role = 'owner' AND status = 'active';

CREATE TABLE IF NOT EXISTS circles_admin.sessions (
  fingerprint char(64) PRIMARY KEY CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  operator_id uuid NOT NULL REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  app_id varchar(128) NOT NULL,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS circles_admin_sessions_operator_app_idx
  ON circles_admin.sessions (operator_id, app_id);
CREATE INDEX IF NOT EXISTS circles_admin_sessions_expiry_idx
  ON circles_admin.sessions (expires_at);

CREATE TABLE IF NOT EXISTS circles_admin.audit (
  id uuid PRIMARY KEY,
  actor_operator_id uuid NOT NULL REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  actor_name varchar(120) NOT NULL,
  actor_role varchar(16) NOT NULL CHECK (actor_role IN ('owner', 'admin', 'moderator', 'analyst')),
  request_id uuid NOT NULL,
  action varchar(64) NOT NULL,
  target_kind varchar(32) NOT NULL,
  target_id varchar(128) NOT NULL,
  note varchar(500) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (actor_operator_id, request_id)
);
CREATE INDEX IF NOT EXISTS circles_admin_audit_created_idx ON circles_admin.audit (created_at DESC);

CREATE TABLE IF NOT EXISTS circles_admin.settings (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  value jsonb NOT NULL,
  updated_by uuid REFERENCES circles_admin.operators(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((value->>'maxUploadMb')::integer BETWEEN 1 AND 20),
  CHECK ((value->>'reportThreshold')::integer BETWEEN 1 AND 100)
);
INSERT INTO circles_admin.settings (singleton, value)
VALUES (true, '{"appName":"Circles","supportEmail":"support@example.invalid","description":"","registrationsOpen":true,"circleCreationEnabled":true,"liveStreamingEnabled":true,"maintenanceMode":false,"maxUploadMb":20,"reportThreshold":3}'::jsonb)
ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS circles_admin.entity_state (
  entity_kind varchar(16) NOT NULL CHECK (entity_kind IN ('user', 'circle', 'post', 'stream')),
  entity_id varchar(32) NOT NULL CHECK (entity_id ~ '^[1-9][0-9]{0,9}$'),
  state jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(state) = 'object'),
  enforcement_requested boolean NOT NULL DEFAULT false,
  enforced_at timestamptz,
  updated_by uuid NOT NULL REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (entity_kind, entity_id),
  CHECK (
    (entity_kind = 'user' AND (NOT (state ? 'status') OR state->>'status' IN ('active', 'suspended')) AND (NOT (state ? 'verified') OR state->>'verified' IN ('true', 'false'))) OR
    (entity_kind = 'circle' AND state->>'status' IN ('active', 'paused')) OR
    (entity_kind = 'post' AND state->>'status' IN ('published', 'removed')) OR
    (entity_kind = 'stream' AND state->>'status' = 'ended')
  )
);

CREATE TABLE IF NOT EXISTS circles_admin.report_reviews (
  id uuid PRIMARY KEY,
  report_id varchar(32) NOT NULL CHECK (report_id ~ '^[1-9][0-9]{0,9}$'),
  reviewer_operator_id uuid NOT NULL REFERENCES circles_admin.operators(id) ON DELETE RESTRICT,
  status varchar(16) NOT NULL CHECK (status IN ('reviewing', 'resolved', 'dismissed')),
  note varchar(500) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS circles_admin_report_reviews_latest_idx
  ON circles_admin.report_reviews (report_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION circles_admin.touch_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.reject_audit_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'circles_admin.audit is immutable';
END;
$$;

CREATE OR REPLACE FUNCTION circles_admin.protect_owner_operator()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'owner operator cannot be changed or removed';
  END IF;
  IF OLD.role = 'owner' THEN
    IF (NEW.id, NEW.name, NEW.email, NEW.open_id, NEW.role, NEW.status, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.name, OLD.email, OLD.open_id, OLD.role, OLD.status, OLD.created_at) THEN
      RAISE EXCEPTION 'owner operator cannot be changed or removed';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.role = 'owner' THEN
    RAISE EXCEPTION 'owner operator must be provisioned by activation SQL';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS circles_admin_operators_touch ON circles_admin.operators;
CREATE TRIGGER circles_admin_operators_touch
  BEFORE UPDATE ON circles_admin.operators
  FOR EACH ROW EXECUTE FUNCTION circles_admin.touch_updated_at();
DROP TRIGGER IF EXISTS circles_admin_operators_protect_owner ON circles_admin.operators;
CREATE TRIGGER circles_admin_operators_protect_owner
  BEFORE UPDATE OR DELETE ON circles_admin.operators
  FOR EACH ROW EXECUTE FUNCTION circles_admin.protect_owner_operator();
DROP TRIGGER IF EXISTS circles_admin_audit_immutable ON circles_admin.audit;
CREATE TRIGGER circles_admin_audit_immutable
  BEFORE UPDATE OR DELETE OR TRUNCATE ON circles_admin.audit
  FOR EACH STATEMENT EXECUTE FUNCTION circles_admin.reject_audit_mutation();

-- Role policies are deliberately permissive only after the separate grants
-- script has explicitly granted a dedicated CIRCLES_ADMIN_DATABASE_URL role.
ALTER TABLE circles_admin.operators ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.operators FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.audit FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.settings FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.entity_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.entity_state FORCE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.report_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_admin.report_reviews FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS circles_admin_operators_runtime ON circles_admin.operators;
CREATE POLICY circles_admin_operators_runtime ON circles_admin.operators FOR ALL TO PUBLIC USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS circles_admin_sessions_runtime ON circles_admin.sessions;
CREATE POLICY circles_admin_sessions_runtime ON circles_admin.sessions FOR ALL TO PUBLIC USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS circles_admin_audit_runtime ON circles_admin.audit;
CREATE POLICY circles_admin_audit_runtime ON circles_admin.audit FOR ALL TO PUBLIC USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS circles_admin_settings_runtime ON circles_admin.settings;
CREATE POLICY circles_admin_settings_runtime ON circles_admin.settings FOR ALL TO PUBLIC USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS circles_admin_entity_state_runtime ON circles_admin.entity_state;
CREATE POLICY circles_admin_entity_state_runtime ON circles_admin.entity_state FOR ALL TO PUBLIC USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS circles_admin_report_reviews_runtime ON circles_admin.report_reviews;
CREATE POLICY circles_admin_report_reviews_runtime ON circles_admin.report_reviews FOR ALL TO PUBLIC USING (true) WITH CHECK (true);

COMMIT;
