-- PREPARED ONLY: G08 local successor; no live migration/activation approval.
-- Requires the exact b22afaf8 whole-source cohort, hardened Admin baseline and
-- app-bound native_require_actor(uuid,text,text,text). Parent owns cohort/capability
-- assembly. Does not replace any old SQL, policy, function or capture.
-- API boundary still requires validated provider/durable session + independent
-- signed exactly-TOTP AMR within 300s. SQL never infers MFA from token refresh.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
SET LOCAL search_path = pg_catalog;
DO $preflight$
DECLARE
  executor oid;
  runtime oid;
  relation record;
  actor oid := to_regprocedure('circles_admin.native_require_actor(uuid,text,text,text)');
  provider oid := to_regprocedure('circles_admin.supabase_session_allowed(text)');
BEGIN
  IF current_user <> 'postgres' OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'G08 requires PostgreSQL17 and the saved postgres installer owner';
  END IF;
  SELECT oid INTO executor FROM pg_roles WHERE rolname = 'circles_admin_native_executor';
  SELECT oid INTO runtime FROM pg_roles WHERE rolname = 'circles_admin_runtime';
  IF executor IS NULL OR runtime IS NULL OR EXISTS (
    SELECT 1 FROM pg_roles WHERE oid = executor AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolinherit OR rolbypassrls)
  ) OR pg_has_role(runtime, executor, 'MEMBER') OR pg_has_role(runtime, executor, 'SET') THEN
    RAISE EXCEPTION 'G08 sealed executor/runtime posture differs';
  END IF;
  IF (SELECT nspowner FROM pg_namespace WHERE nspname = 'circles_admin') IS DISTINCT FROM (SELECT oid FROM pg_roles WHERE rolname = 'postgres') THEN
    RAISE EXCEPTION 'G08 schema owner differs';
  END IF;
  IF actor IS NULL OR provider IS NULL OR NOT EXISTS (
    SELECT 1 FROM pg_proc WHERE oid = actor AND proowner = executor AND prosecdef AND provolatile = 'v'
      AND proconfig @> ARRAY['search_path=pg_catalog, circles_admin, circles_app']
  ) OR has_function_privilege('public', actor, 'EXECUTE') OR has_function_privilege(runtime, actor, 'EXECUTE')
    OR NOT has_function_privilege(executor, provider, 'EXECUTE') OR has_function_privilege('public', provider, 'EXECUTE') THEN
    RAISE EXCEPTION 'G08 requires the sealed app-bound actor and provider predicate';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'circles_admin' AND p.proname = 'native_retained_metrics') THEN
    RAISE EXCEPTION 'G08 reader already exists: review exact installed receipt rather than overwrite';
  END IF;
  FOR relation IN SELECT * FROM (VALUES
    ('circles'), ('posts'), ('userAgeRecords'), ('userBlocks'), ('accountSuspensions'),
    ('contentTakedowns'), ('follows'), ('activeHostLeases'), ('activityItems'), ('socialUploads')
  ) AS required(name) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'circles_app' AND c.relname = relation.name AND c.relkind = 'r' AND c.relrowsecurity) THEN
      RAISE EXCEPTION 'G08 missing RLS source dependency %', relation.name;
    END IF;
  END LOOP;
END;
$preflight$;

-- No new direct Admin runtime source grant, identity, session or private-createdAt
-- grant. Existing native actor grants are reused unchanged. Sealed-only fixed
-- source visibility inputs below never become MobileTable read authorization.
GRANT SELECT ("userId", "dateOfBirth", status, "verificationStatus") ON circles_app."userAgeRecords" TO circles_admin_native_executor;
GRANT SELECT ("blockerId", "blockedId") ON circles_app."userBlocks" TO circles_admin_native_executor;
GRANT SELECT ("userId") ON circles_app."accountSuspensions" TO circles_admin_native_executor;
GRANT SELECT ("targetType", "targetId") ON circles_app."contentTakedowns" TO circles_admin_native_executor;
-- follows.createdAt is an already-sanctioned aggregate input; not returned/used for a new series.
GRANT SELECT ("createdAt") ON circles_app.follows TO circles_admin_native_executor;
GRANT SELECT (kind, "readAt") ON circles_app."activityItems" TO circles_admin_native_executor;
GRANT SELECT ("mimeType", bytes, "claimedAt") ON circles_app."socialUploads" TO circles_admin_native_executor;
-- Existing native executor SELECT on circles/posts/activeHostLeases is preserved.
DO $policies$
DECLARE relation record;
BEGIN
  FOR relation IN SELECT * FROM (VALUES
    ('userAgeRecords'), ('userBlocks'), ('accountSuspensions'), ('contentTakedowns'),
    ('follows'), ('activityItems'), ('socialUploads')
  ) AS required(name) LOOP
    EXECUTE format('CREATE POLICY %I ON circles_app.%I FOR SELECT TO circles_admin_native_executor USING (true)',
      'g08_retained_metrics_' || relation.name || '_read', relation.name);
  END LOOP;
END;
$policies$;

-- Transient installer-only SET/CREATE is removed before commit. Runtime receives no membership.
DO $setup$
BEGIN
  PERFORM set_config('circles_admin.g08_principal', current_user, true);
  PERFORM set_config('circles_admin.g08_had_set', pg_has_role(current_user,'circles_admin_native_executor','SET')::text, true);
  PERFORM set_config('circles_admin.g08_had_member', pg_has_role(current_user,'circles_admin_native_executor','MEMBER')::text, true);
  PERFORM set_config('circles_admin.g08_had_create', has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE')::text, true);
  IF NOT pg_has_role(current_user,'circles_admin_native_executor','SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE', current_user);
  END IF;
  IF NOT has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') THEN
    GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
  END IF;
END;
$setup$;
SELECT set_config('role','circles_admin_native_executor',true);
CREATE FUNCTION circles_admin.native_retained_metrics(
  p_operator_id uuid, p_open_id text, p_session_fingerprint text, p_app_id text,
  p_from timestamptz, p_to timestamptz
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE
SET search_path = pg_catalog, circles_admin, circles_app
AS $metrics$
DECLARE
  actor record;
  band text;
  today date := (transaction_timestamp() AT TIME ZONE 'UTC')::date;
  result jsonb;
BEGIN
  IF current_setting('transaction_isolation') <> 'repeatable read' THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST a repeatable-read snapshot is required' USING ERRCODE = 'P0001';
  END IF;
  IF p_from IS NULL OR p_to IS NULL OR NOT isfinite(p_from) OR NOT isfinite(p_to)
    OR p_from < timestamptz '1970-01-01 00:00:00+00' OR p_to >= timestamptz '10000-01-01 00:00:00+00'
    OR p_from >= p_to OR p_to - p_from > interval '90 days'
    OR p_from AT TIME ZONE 'UTC' <> date_trunc('day', p_from AT TIME ZONE 'UTC')
    OR p_to AT TIME ZONE 'UTC' <> date_trunc('day', p_to AT TIME ZONE 'UTC') THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST require 1-90 UTC midnight day buckets in [from,to)' USING ERRCODE = 'P0001';
  END IF;
  SELECT * INTO actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_session_fingerprint,p_app_id);
  IF actor.operator_role NOT IN ('owner','admin','moderator','analyst')
    OR NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current app-bound provider/source authority is required' USING ERRCODE = 'P0001';
  END IF;
  -- A conservative verified-only subset of the current source gate. We never
  -- guess server env/self-declaration policy or leak DOB/status. Source admin
  -- does NOT bypass age, blocks, takedowns or the public-directory boundary.
  SELECT CASE
    WHEN a."dateOfBirth" <= (today - make_interval(years => 18))::date THEN 'adult'
    WHEN a."dateOfBirth" <= (today - make_interval(years => 16))::date THEN 'teen'
    ELSE NULL END INTO band
  FROM circles_app."userAgeRecords" a
  WHERE a."userId" = actor.source_user_id AND a.status = 'accepted'
    AND a."verificationStatus" = 'verified' AND a."dateOfBirth" IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM circles_app."accountSuspensions" s WHERE s."userId" = actor.source_user_id);

  WITH eligible_people AS MATERIALIZED (
    SELECT a."userId", a."dateOfBirth" FROM circles_app."userAgeRecords" a
    WHERE band IS NOT NULL AND a.status = 'accepted' AND a."verificationStatus" = 'verified'
      AND a."dateOfBirth" IS NOT NULL AND CASE
        WHEN a."dateOfBirth" <= (today - make_interval(years => 18))::date THEN 'adult'
        WHEN a."dateOfBirth" <= (today - make_interval(years => 16))::date THEN 'teen' ELSE NULL END = band
      AND NOT EXISTS (SELECT 1 FROM circles_app."accountSuspensions" s WHERE s."userId" = a."userId")
      AND NOT EXISTS (SELECT 1 FROM circles_app."userBlocks" b
        WHERE (b."blockerId" = actor.source_user_id AND b."blockedId" = a."userId")
           OR (b."blockedId" = actor.source_user_id AND b."blockerId" = a."userId"))
  ), visible_circles AS MATERIALIZED (
    SELECT c.id, c."createdAt" FROM circles_app.circles c
    JOIN eligible_people owner_age ON owner_age."userId" = c."ownerId"
    WHERE c.privacy = 'public' AND c.space IS NOT NULL AND c.space = band
  ), visible_posts AS MATERIALIZED (
    SELECT p."createdAt" FROM circles_app.posts p
    JOIN eligible_people a ON a."userId" = p."authorId"
    WHERE (p."circleId" IS NULL OR EXISTS (SELECT 1 FROM visible_circles c WHERE c.id = p."circleId"))
      AND CASE WHEN p.space IS NOT NULL THEN p.space = band ELSE CASE
        WHEN a."dateOfBirth" <= ((p."createdAt" AT TIME ZONE 'UTC')::date - make_interval(years => 18))::date THEN 'adult'
        WHEN a."dateOfBirth" <= ((p."createdAt" AT TIME ZONE 'UTC')::date - make_interval(years => 16))::date THEN 'teen' ELSE NULL END = band END
      AND NOT EXISTS (SELECT 1 FROM circles_app."contentTakedowns" t WHERE t."targetType" = 'post' AND t."targetId" = p.id)
  ), days AS (
    SELECT bucket_start FROM generate_series(p_from AT TIME ZONE 'UTC', (p_to AT TIME ZONE 'UTC') - interval '1 day', interval '1 day') AS bucket_start
  ), circle_days AS (
    SELECT date_trunc('day', "createdAt" AT TIME ZONE 'UTC') AS bucket_start, count(*) AS amount
    FROM visible_circles WHERE "createdAt" >= p_from AND "createdAt" < p_to GROUP BY 1
  ), post_days AS (
    SELECT date_trunc('day', "createdAt" AT TIME ZONE 'UTC') AS bucket_start, count(*) AS amount
    FROM visible_posts WHERE "createdAt" >= p_from AND "createdAt" < p_to GROUP BY 1
  )
  SELECT jsonb_build_object(
    'schemaVersion', 1,
    'generatedAt', to_char(transaction_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'from', to_char(p_from AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'to', to_char(p_to AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'operatorRole', actor.operator_role, 'ageBand', band,
    'metrics', jsonb_build_object(
      'publicCircles', CASE WHEN band IS NULL THEN NULL ELSE (SELECT count(*) FROM visible_circles) END,
      'publicPosts', CASE WHEN band IS NULL THEN NULL ELSE (SELECT count(*) FROM visible_posts) END,
      'activeHostLeases', (SELECT count(*) FROM circles_app."activeHostLeases" WHERE "streamId" IS NOT NULL AND "lastHeartbeatAt" > transaction_timestamp() - interval '45 seconds'),
      'follows', (SELECT count(*) FROM circles_app.follows),
      'activityItems', (SELECT count(*) FROM circles_app."activityItems"),
      'unreadActivityItems', (SELECT count(*) FROM circles_app."activityItems" WHERE "readAt" IS NULL),
      'uploads', (SELECT count(*) FROM circles_app."socialUploads"),
      'uploadBytes', (SELECT coalesce(sum(bytes),0) FROM circles_app."socialUploads"),
      'claimedUploads', (SELECT count(*) FROM circles_app."socialUploads" WHERE "claimedAt" IS NOT NULL)
    ),
    'buckets', (SELECT jsonb_agg(jsonb_build_object(
      'from', to_char(d.bucket_start, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'to', to_char(d.bucket_start + interval '1 day', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'publicCircles', CASE WHEN band IS NULL THEN NULL ELSE coalesce(c.amount,0) END,
      'publicPosts', CASE WHEN band IS NULL THEN NULL ELSE coalesce(p.amount,0) END
    ) ORDER BY d.bucket_start) FROM days d LEFT JOIN circle_days c ON c.bucket_start = d.bucket_start LEFT JOIN post_days p ON p.bucket_start = d.bucket_start)
  ) INTO result;
  RETURN result;
END;
$metrics$;
ALTER FUNCTION circles_admin.native_retained_metrics(uuid,text,text,text,timestamptz,timestamptz) OWNER TO circles_admin_native_executor;
REVOKE ALL ON FUNCTION circles_admin.native_retained_metrics(uuid,text,text,text,timestamptz,timestamptz) FROM PUBLIC, anon, authenticated, service_role, circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_retained_metrics(uuid,text,text,text,timestamptz,timestamptz) TO circles_admin_runtime;
SELECT set_config('role',current_setting('circles_admin.g08_principal'),true);
DO $cleanup$
BEGIN
  IF current_setting('circles_admin.g08_had_create')::boolean = false THEN
    REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  END IF;
  IF current_setting('circles_admin.g08_had_set')::boolean = false THEN
    IF current_setting('circles_admin.g08_had_member')::boolean THEN
      EXECUTE format('REVOKE SET OPTION FOR circles_admin_native_executor FROM %I', current_user);
    ELSE
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I', current_user);
    END IF;
  END IF;
END;
$cleanup$;
COMMIT;
