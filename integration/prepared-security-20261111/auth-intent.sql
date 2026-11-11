-- PREPARED ONLY. Additive auth-intent v1. Owner approval required; never auto-run.
-- Does not modify installed native/index SQL, existing schemas' DDL, grants or rows.
BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '15s';
DO $guard$
BEGIN
  IF current_user <> 'postgres' OR current_setting('server_version_num')::int / 10000 <> 17 THEN
    RAISE EXCEPTION 'requires PostgreSQL 17 owner';
  END IF;
  -- FORCE RLS has no policies: SECURITY DEFINER owner must already bypass RLS.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'requires postgres SUPERUSER or BYPASSRLS for policy-free FORCE RLS';
  END IF;
  IF to_regnamespace('circles_auth_intent') IS NOT NULL THEN RAISE EXCEPTION 'already installed or conflicting schema'; END IF;
  IF to_regclass('circles_admin.sessions') IS NULL THEN RAISE EXCEPTION 'requires durable admin sessions'; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'circles_admin_runtime'
    AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls) THEN
    RAISE EXCEPTION 'requires sealed runtime role';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member
    WHERE r.rolname = 'circles_admin_runtime') THEN RAISE EXCEPTION 'runtime membership drift'; END IF;
END
$guard$;
CREATE SCHEMA circles_auth_intent AUTHORIZATION postgres;
REVOKE ALL ON SCHEMA circles_auth_intent FROM PUBLIC;
CREATE TABLE circles_auth_intent.intents (
  app_id text NOT NULL CHECK (char_length(app_id) BETWEEN 1 AND 256),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  state text NOT NULL CHECK (state IN ('pending', 'issued', 'canceled')),
  expires_at timestamptz NOT NULL,
  issued_fingerprint text CHECK (issued_fingerprint ~ '^[a-f0-9]{64}$'),
  PRIMARY KEY (app_id, fingerprint),
  CHECK ((state = 'pending' AND issued_fingerprint IS NULL) OR (state = 'issued' AND issued_fingerprint IS NOT NULL) OR state = 'canceled')
);
ALTER TABLE circles_auth_intent.intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_auth_intent.intents FORCE ROW LEVEL SECURITY;
REVOKE ALL ON circles_auth_intent.intents FROM PUBLIC;
CREATE FUNCTION circles_auth_intent.begin_intent(p_app text, p_intent text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $begin$
DECLARE v_state text; v_expiry timestamptz;
BEGIN
  IF circles_auth_intent.health() IS DISTINCT FROM true THEN RETURN false; END IF;
  IF p_app IS NULL OR char_length(p_app) NOT BETWEEN 1 AND 256 OR p_intent IS NULL OR p_intent !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
  INSERT INTO circles_auth_intent.intents(app_id,fingerprint,state,expires_at)
    VALUES(p_app,p_intent,'pending',clock_timestamp() + interval '10 minutes') ON CONFLICT DO NOTHING;
  SELECT state, expires_at INTO v_state,v_expiry FROM circles_auth_intent.intents
    WHERE app_id = p_app AND fingerprint = p_intent FOR UPDATE;
  RETURN v_state = 'pending' AND v_expiry > clock_timestamp();
END
$begin$;
CREATE FUNCTION circles_auth_intent.claim_intent(p_app text, p_intent text, p_session text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $claim$
DECLARE v_state text; v_expiry timestamptz;
BEGIN
  IF circles_auth_intent.health() IS DISTINCT FROM true THEN RETURN false; END IF;
  IF p_app IS NULL OR char_length(p_app) NOT BETWEEN 1 AND 256 OR p_intent IS NULL OR p_intent !~ '^[a-f0-9]{64}$'
    OR p_session IS NULL OR p_session !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
  SELECT state,expires_at INTO v_state,v_expiry FROM circles_auth_intent.intents
    WHERE app_id = p_app AND fingerprint = p_intent FOR UPDATE;
  IF NOT FOUND OR v_state <> 'pending' OR v_expiry <= clock_timestamp() THEN RETURN false; END IF;
  UPDATE circles_auth_intent.intents SET state = 'issued', issued_fingerprint = p_session
    WHERE app_id = p_app AND fingerprint = p_intent;
  RETURN true;
END
$claim$;
CREATE FUNCTION circles_auth_intent.cancel_intents(p_app text, p_intents text[], p_sessions text[])
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $cancel$
DECLARE v_intent text; v_session text;
BEGIN
  IF circles_auth_intent.health() IS DISTINCT FROM true THEN RETURN false; END IF;
  IF p_app IS NULL OR char_length(p_app) NOT BETWEEN 1 AND 256 OR p_intents IS NULL OR p_sessions IS NULL
    OR cardinality(p_intents) > 64 OR cardinality(p_sessions) > 128
    OR EXISTS (SELECT 1 FROM unnest(p_intents || p_sessions) v WHERE v IS NULL OR v !~ '^[a-f0-9]{64}$') THEN RETURN false; END IF;
  -- Sort intention locks: cancellation and claim share this authoritative row.
  FOR v_intent IN SELECT DISTINCT v FROM unnest(p_intents) v ORDER BY v LOOP
    INSERT INTO circles_auth_intent.intents(app_id,fingerprint,state,expires_at)
      VALUES(p_app,v_intent,'canceled',clock_timestamp() + interval '10 minutes') ON CONFLICT DO NOTHING;
    UPDATE circles_auth_intent.intents SET state = 'canceled'
      WHERE app_id = p_app AND fingerprint = v_intent RETURNING issued_fingerprint INTO v_session;
    IF v_session IS NOT NULL THEN
      UPDATE circles_admin.sessions SET revoked_at = COALESCE(revoked_at,clock_timestamp())
        WHERE fingerprint = v_session AND app_id = p_app;
    END IF;
  END LOOP;
  UPDATE circles_admin.sessions SET revoked_at = COALESCE(revoked_at,clock_timestamp())
    WHERE fingerprint = ANY(p_sessions) AND app_id = p_app;
  RETURN true;
END
$cancel$;
CREATE FUNCTION circles_auth_intent.health()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $health$
  SELECT
    EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres' AND (rolsuper OR rolbypassrls))
    AND (SELECT count(*) = 1 FROM pg_namespace WHERE nspname = 'circles_auth_intent' AND nspowner = (SELECT oid FROM pg_roles WHERE rolname = 'postgres'))
    AND (SELECT count(*) = 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'circles_auth_intent' AND c.relname = 'intents' AND c.relkind = 'r' AND c.relrowsecurity AND c.relforcerowsecurity AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = 'postgres'))
    AND (SELECT array_agg(a.attname::text ORDER BY a.attnum) = ARRAY['app_id','fingerprint','state','expires_at','issued_fingerprint'] FROM pg_attribute a WHERE a.attrelid = 'circles_auth_intent.intents'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
    AND (SELECT array_agg(format_type(a.atttypid,a.atttypmod) ORDER BY a.attnum) = ARRAY['text','text','text','timestamp with time zone','text'] AND array_agg(a.attnotnull ORDER BY a.attnum) = ARRAY[true,true,true,true,false] FROM pg_attribute a WHERE a.attrelid='circles_auth_intent.intents'::regclass AND a.attnum > 0 AND NOT a.attisdropped)
    AND (SELECT count(*) = 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_auth_intent' AND c.relkind='r')
    AND (SELECT count(*) = 6 AND count(*) FILTER (WHERE contype='c') = 5 AND count(*) FILTER (WHERE contype='p') = 1 AND bool_and(convalidated) FROM pg_constraint WHERE conrelid='circles_auth_intent.intents'::regclass)
    AND (SELECT count(*) = 1 AND bool_and(indisvalid AND indisready AND indisprimary) FROM pg_index WHERE indrelid='circles_auth_intent.intents'::regclass)
    AND NOT EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='circles_auth_intent.intents'::regclass)
    AND NOT EXISTS (SELECT 1 FROM pg_class c CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl,acldefault('r',c.relowner))) acl WHERE c.oid='circles_auth_intent.intents'::regclass AND acl.grantee <> c.relowner)
    AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='circles_admin_runtime' AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolreplication AND NOT rolbypassrls)
    AND NOT EXISTS (SELECT 1 FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member WHERE r.rolname='circles_admin_runtime')
    AND (SELECT count(*) = 4 AND bool_and(p.prosecdef AND p.proowner = (SELECT oid FROM pg_roles WHERE rolname = 'postgres') AND p.proconfig = ARRAY['search_path=pg_catalog']) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'circles_auth_intent')
    AND (SELECT count(*) = 3 AND bool_and(md5(p.prosrc) = expected.digest) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN (VALUES ('begin_intent','c6f4ee3fe1ee4098d110ee1a04b69fab'),('claim_intent','09f63e691da6b55a558f9ba54f98967c'),('cancel_intents','baef42e52145747ddf125eaf1e096a7c')) expected(name,digest) ON p.proname=expected.name WHERE n.nspname='circles_auth_intent')
    AND (SELECT array_agg(p.proname::text || '/' || p.pronargs::text ORDER BY p.proname) = ARRAY['begin_intent/2','cancel_intents/3','claim_intent/3','health/0'] FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_auth_intent')
    AND NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid='circles_auth_intent.intents'::regclass AND a.attnum > 0 AND a.attacl IS NOT NULL)
    AND NOT has_table_privilege('circles_admin_runtime','circles_auth_intent.intents','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
    AND NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl,acldefault('f',p.proowner))) acl WHERE n.nspname = 'circles_auth_intent' AND acl.grantee NOT IN ((SELECT oid FROM pg_roles WHERE rolname = 'postgres'),(SELECT oid FROM pg_roles WHERE rolname = 'circles_admin_runtime')))
$health$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA circles_auth_intent FROM PUBLIC;
GRANT USAGE ON SCHEMA circles_auth_intent TO circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_auth_intent.begin_intent(text,text), circles_auth_intent.claim_intent(text,text,text), circles_auth_intent.cancel_intents(text,text[],text[]), circles_auth_intent.health() TO circles_admin_runtime;
DO $verify$
BEGIN
  IF circles_auth_intent.health() IS DISTINCT FROM true THEN RAISE EXCEPTION 'auth-intent posture is unready'; END IF;
END
$verify$;
COMMIT;
