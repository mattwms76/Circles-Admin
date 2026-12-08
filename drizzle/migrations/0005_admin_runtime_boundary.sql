-- Author: Grok
-- Runtime authority and initial-owner boundary. Apply after the existing admin
-- security installation in an owner-reviewed transaction; it is additive and
-- deliberately preserves pre-existing operator and audit records.
BEGIN;

DO $runtime_boundary_owner$
DECLARE
  v_schema_owner oid;
  v_current oid;
BEGIN
  SELECT admin_schema.nspowner
    INTO v_schema_owner
    FROM pg_catalog.pg_namespace AS admin_schema
   WHERE admin_schema.nspname = 'circles_admin';
  SELECT role.oid
    INTO v_current
    FROM pg_catalog.pg_roles AS role
   WHERE role.rolname = current_user;

  IF v_schema_owner IS NULL
     OR v_current IS NULL
     OR v_current <> v_schema_owner
     OR to_regclass('circles_admin.operators') IS NULL
     OR to_regclass('circles_app.users') IS NULL THEN
    RAISE EXCEPTION
      'Runtime boundary migration requires the circles_admin schema owner and installed source/operator tables';
  END IF;
END;
$runtime_boundary_owner$;

-- The prior trigger handled UPDATE/DELETE only. Keep its existing immutable-owner
-- metadata comparison, add an INSERT branch, and permit owner insertion only when
-- the active current_user is the exact circles_admin schema owner (as it is inside
-- the reviewed SECURITY DEFINER routine below). The runtime cannot SET that owner
-- role under the separate preflight contract.
CREATE OR REPLACE FUNCTION circles_admin.protect_owner_operator()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $protect_owner_operator$
DECLARE
  v_schema_owner oid;
  v_current oid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'owner' THEN
      SELECT admin_schema.nspowner
        INTO v_schema_owner
        FROM pg_catalog.pg_namespace AS admin_schema
       WHERE admin_schema.nspname = 'circles_admin';
      SELECT role.oid
        INTO v_current
        FROM pg_catalog.pg_roles AS role
       WHERE role.rolname = current_user;
      IF v_schema_owner IS NULL OR v_current IS NULL OR v_current <> v_schema_owner THEN
        RAISE EXCEPTION 'owner operator must be provisioned by the schema-owner initial-owner routine';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'owner' THEN
      RAISE EXCEPTION 'owner operator cannot be changed or removed';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.role = 'owner' THEN
    IF (NEW.id, NEW.name, NEW.email, NEW.open_id, NEW.role, NEW.status, NEW.created_at)
       IS DISTINCT FROM
       (OLD.id, OLD.name, OLD.email, OLD.open_id, OLD.role, OLD.status, OLD.created_at) THEN
      RAISE EXCEPTION 'owner operator cannot be changed or removed';
    END IF;
    RETURN NEW;
  END IF;

  -- This catches every non-owner to owner UPDATE promotion, independently of
  -- table privileges or a future policy relaxation.
  IF NEW.role = 'owner' THEN
    RAISE EXCEPTION 'owner operator must be provisioned by the schema-owner initial-owner routine';
  END IF;
  RETURN NEW;
END;
$protect_owner_operator$;

DROP TRIGGER IF EXISTS circles_admin_operators_protect_owner
  ON circles_admin.operators;
CREATE TRIGGER circles_admin_operators_protect_owner
  BEFORE INSERT OR UPDATE OR DELETE ON circles_admin.operators
  FOR EACH ROW EXECUTE FUNCTION circles_admin.protect_owner_operator();

-- Preserve lower-ranked operator provisioning while explicitly denying owner-row
-- INSERT through runtime RLS. UPDATE promotion remains denied by the INSERT-aware
-- trigger above, which still allows last_active_at for an existing owner record.
DROP POLICY IF EXISTS circles_admin_runtime_operators_insert
  ON circles_admin.operators;
CREATE POLICY circles_admin_runtime_operators_insert
  ON circles_admin.operators
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (role <> 'owner');
DROP POLICY IF EXISTS circles_admin_runtime_owner_insert_guard
  ON circles_admin.operators;
CREATE POLICY circles_admin_runtime_owner_insert_guard
  ON circles_admin.operators AS RESTRICTIVE
  FOR INSERT TO circles_admin_runtime
  WITH CHECK (role <> 'owner');

-- The installer must be the schema owner. The function's owner gets the implicit
-- owner EXECUTE right, while every other principal listed below is explicitly
-- denied. It has no HTTP/API integration and never creates or changes a source
-- account: it can only link a supplied existing source openId of at most 64 chars.
CREATE OR REPLACE FUNCTION circles_admin.provision_initial_owner(
  p_operator_id uuid,
  p_name text,
  p_email text,
  p_open_id text
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app
AS $provision_initial_owner$
DECLARE
  v_schema_owner oid;
  v_current oid;
BEGIN
  SELECT admin_schema.nspowner
    INTO v_schema_owner
    FROM pg_catalog.pg_namespace AS admin_schema
   WHERE admin_schema.nspname = 'circles_admin';
  SELECT role.oid
    INTO v_current
    FROM pg_catalog.pg_roles AS role
   WHERE role.rolname = current_user;

  -- SECURITY DEFINER changes current_user to the routine owner. Requiring the
  -- original login to be that same role rejects SET ROLE/member call paths.
  IF v_schema_owner IS NULL
     OR v_current IS NULL
     OR v_current <> v_schema_owner
     OR session_user <> current_user THEN
    RAISE EXCEPTION 'INITIAL_OWNER_FORBIDDEN schema-owner login is required'
      USING ERRCODE = 'P0001';
  END IF;

  IF p_operator_id IS NULL
     OR p_name IS NULL
     OR btrim(p_name) = ''
     OR p_email IS NULL
     OR position('@' IN p_email) <= 1
     OR p_open_id IS NULL
     OR p_open_id <> btrim(p_open_id)
     OR char_length(p_open_id) < 1
     OR char_length(p_open_id) > 64 THEN
    RAISE EXCEPTION 'INITIAL_OWNER_FORBIDDEN owner link input is invalid'
      USING ERRCODE = 'P0001';
  END IF;

  -- Serialize the no-owner state. This checks all historical owner records,
  -- including revoked ones, so a second initial-owner provisioning attempt is
  -- permanently denied rather than merely blocked by the active-owner index.
  PERFORM pg_catalog.pg_advisory_xact_lock(195928116, 1);
  IF EXISTS (
    SELECT 1
      FROM circles_admin.operators AS existing_owner
     WHERE existing_owner.role = 'owner'
     LIMIT 1
  ) THEN
    RAISE EXCEPTION 'INITIAL_OWNER_FORBIDDEN an owner is already provisioned'
      USING ERRCODE = 'P0001';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM circles_app.users AS source_user
     WHERE source_user."openId" = p_open_id
     LIMIT 1
  ) THEN
    RAISE EXCEPTION 'INITIAL_OWNER_FORBIDDEN source identity is unavailable'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO circles_admin.operators (id, name, email, open_id, role)
  VALUES (p_operator_id, p_name, p_email, p_open_id, 'owner');
END;
$provision_initial_owner$;
ALTER FUNCTION circles_admin.provision_initial_owner(uuid, text, text, text)
  OWNER TO CURRENT_USER;

REVOKE ALL ON FUNCTION circles_admin.provision_initial_owner(uuid, text, text, text)
  FROM PUBLIC, anon, authenticated, service_role, circles_admin_runtime,
       circles_admin_native_executor;

COMMIT;
