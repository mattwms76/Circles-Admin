-- PREPARED ONLY: G11 final additive source-b22 restore/replay successor.
-- Historical004/hold001/hold002 bytes unchanged. No activation by function name.
-- Parent exact whole-source/capability/health/recovery + independent signed
-- exactly-TOTP (<=300s) API freshness and bound receipt matching remain required.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
DO $preflight$
DECLARE r record; p pg_catalog.pg_proc%ROWTYPE; executor oid; runtime oid;
BEGIN
  IF session_user<>'postgres' OR current_user<>'postgres'
    OR current_setting('circles.dbpolicy_approval',true) IS DISTINCT FROM 'DBPOLICY_OWNER_APPROVED_V1'
    OR current_setting('server_version_num')::integer NOT BETWEEN 170000 AND 179999 THEN
    RAISE EXCEPTION 'G11 requires explicit saved postgres owner approval and PostgreSQL 17.x';
  END IF;
  SELECT oid INTO executor FROM pg_catalog.pg_roles WHERE rolname='circles_admin_native_executor';
  SELECT oid INTO runtime FROM pg_catalog.pg_roles WHERE rolname='circles_admin_runtime';
  IF executor IS NULL OR runtime IS NULL OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE oid=executor
    AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls))
    OR pg_has_role(runtime,executor,'MEMBER') OR pg_has_role(runtime,executor,'SET')
    OR has_schema_privilege(executor,'circles_admin','CREATE') THEN
    RAISE EXCEPTION 'G11 sealed executor posture/membership/schema privilege drift';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=executor)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE roleid=executor AND
      (member<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') OR NOT admin_option OR inherit_option OR set_option)) THEN
    RAISE EXCEPTION 'G11 unreviewed sealed executor role edge';
  END IF;
  IF (SELECT nspowner FROM pg_catalog.pg_namespace WHERE nspname='circles_admin') IS DISTINCT FROM
    (SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') THEN
    RAISE EXCEPTION 'G11 schema ownership drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES
    ('native_require_actor','uuid, text, text, text',false),
    ('native_append_audit','uuid, text, text, integer, uuid, text, text, text, text, text, jsonb',false),
    ('native_user_suspend','uuid, text, text, text, uuid, text, text, integer',true),
    ('native_user_unsuspend','uuid, text, text, text, uuid, text, text, integer',true),
    ('native_post_takedown','uuid, text, text, text, uuid, text, text, integer',true),
    ('native_assert_replay','uuid, text, text, text, text, integer, integer',true)
  ) x(name,args,runtime_execute) LOOP
    SELECT q.* INTO p FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname=r.name AND pg_catalog.oidvectortypes(q.proargtypes)=r.args;
    IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
      OR NOT ('search_path=pg_catalog, circles_admin, circles_app'=ANY(COALESCE(p.proconfig,ARRAY[]::text[])))
      OR has_function_privilege('public',p.oid,'EXECUTE')
      OR has_function_privilege(runtime,p.oid,'EXECUTE') IS DISTINCT FROM r.runtime_execute
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(COALESCE(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
        WHERE a.grantee<>executor AND (NOT r.runtime_execute OR a.grantee<>runtime)) THEN
      RAISE EXCEPTION 'G11 sealed actor/audit/G09 prerequisite drift: %',r.name;
    END IF;
    IF (SELECT count(*) FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname=r.name)<>1 THEN
      RAISE EXCEPTION 'G11 prerequisite overload drift: %',r.name;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy WHERE polrelid='circles_admin.sessions'::regclass
    AND polname='circles_admin_sessions_provider_allowed' AND NOT polpermissive AND polcmd='r' AND executor=ANY(polroles)
    AND pg_get_expr(polqual,polrelid)='circles_admin.supabase_session_allowed((fingerprint)::text)')
    OR NOT has_function_privilege(executor,'circles_admin.supabase_session_allowed(text)','EXECUTE') THEN
    RAISE EXCEPTION 'G11 provider-bound session prerequisite drift';
  END IF;
  -- Reuse the immutable invoker guard for lock-only UPDATE privileges. Never
  -- grant metadata mutation just to obtain SELECT FOR UPDATE permission.
  SELECT q.* INTO p FROM pg_catalog.pg_proc q WHERE q.oid=to_regprocedure('circles_admin.reject_native_control_lock_mutation()');
  IF NOT FOUND OR p.proowner<>(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='postgres') OR p.prosecdef
    OR p.prorettype<>'pg_catalog.trigger'::regtype OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']
    OR strpos(p.prosrc,'current_user = ''circles_admin_native_executor''')=0 THEN
    RAISE EXCEPTION 'G11 lock-only guard prerequisite drift';
  END IF;
  FOR r IN SELECT * FROM (VALUES ('users'),('posts'),('moderationCases'),('moderationAppeals'),
    ('contentTakedowns'),('safetyReports'),('safetyAdminActions')) x(name) LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='circles_app' AND c.relname=r.name AND c.relkind='r' AND c.relrowsecurity AND c.relforcerowsecurity) THEN
      RAISE EXCEPTION 'G11 requires exact source FORCE RLS dependency: %',r.name;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM pg_catalog.pg_attribute WHERE attrelid='circles_app."contentTakedowns"'::regclass
    AND NOT attisdropped AND ((attname='purgeAfter' AND atttypid='timestamptz'::regtype AND attnotnull)
      OR (attname='purgedAt' AND atttypid='timestamptz'::regtype AND NOT attnotnull)))<>2 THEN
    RAISE EXCEPTION 'G11 requires complete source hold columns';
  END IF;
  IF pg_get_serial_sequence('circles_app."contentTakedowns"','id') IS DISTINCT FROM 'circles_app."contentTakedowns_id_seq"' THEN
    RAISE EXCEPTION 'G11 source takedown identity sequence drift';
  END IF;
  -- Only the reviewed sealed hold predecessor is supported, or genuinely absent
  -- optional hold helpers. Foreign owners/overloads are never silently dropped.
  FOR r IN SELECT * FROM (VALUES
    ('native_post_restore','uuid, text, text, text, uuid, text, text, integer'),
    ('native_post_removal_hold','integer')) x(name,args) LOOP
    IF EXISTS(SELECT 1 FROM pg_proc q JOIN pg_namespace n ON n.oid=q.pronamespace
      WHERE n.nspname='circles_admin' AND q.proname=r.name) THEN
      SELECT q.* INTO p FROM pg_proc q JOIN pg_namespace n ON n.oid=q.pronamespace
        WHERE n.nspname='circles_admin' AND q.proname=r.name AND oidvectortypes(q.proargtypes)=r.args;
      IF NOT FOUND OR p.proowner<>executor OR NOT p.prosecdef
        OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, circles_admin, circles_app']
        OR has_function_privilege('public',p.oid,'EXECUTE') OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
        OR EXISTS(SELECT 1 FROM aclexplode(p.proacl) a WHERE a.grantee NOT IN (executor,runtime))
        OR (SELECT count(*) FROM pg_proc q JOIN pg_namespace n ON n.oid=q.pronamespace
            WHERE n.nspname='circles_admin' AND q.proname=r.name)<>1 THEN
        RAISE EXCEPTION 'G11 sealed optional hold predecessor drift: %',r.name;
      END IF;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_policy WHERE polrelid='circles_app."contentTakedowns"'::regclass
    AND polname='circles_admin_g11_hold_delete') THEN
    RAISE EXCEPTION 'G11 fresh additive installation required; reapplication refused';
  END IF;
END;
$preflight$;
DO $exact_consumer_preflight$
DECLARE ready boolean;
BEGIN
 SELECT q.ready INTO ready FROM (
WITH expected AS (
 SELECT value AS item FROM jsonb_array_elements('[{"name":"activityItems","columns":[["id","integer",true,"d",null],["recipientId","integer",true,"",null],["actorId","integer",false,"",null],["kind","character varying(32)",true,"",null],["sourceId","integer",true,"",null],["circleId","integer",false,"",null],["postId","integer",false,"",null],["createdAt","timestamp with time zone",true,"","now()"],["readAt","timestamp with time zone",false,"",null]],"constraints":[["activityItems_actorId_fkey","f",true,"FOREIGN KEY (\"actorId\") REFERENCES circles_app.users(id) ON DELETE SET NULL"],["activityItems_circleId_fkey","f",true,"FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE SET NULL"],["activityItems_pkey","p",true,"PRIMARY KEY (id)"],["activityItems_postId_fkey","f",true,"FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE SET NULL"],["activityItems_recipientId_fkey","f",true,"FOREIGN KEY (\"recipientId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"],["activity_items_kind_check","c",true,"CHECK (kind::text = ANY (ARRAY[''comment_on_your_post''::character varying, ''membership_approved''::character varying, ''moderation_post_removed''::character varying, ''moderation_appeal_received''::character varying, ''moderation_appeal_decided''::character varying]::text[]))"],["activity_items_recipient_kind_source_unique","u",true,"UNIQUE (\"recipientId\", kind, \"sourceId\")"],["activity_items_source_id_positive_check","c",true,"CHECK (\"sourceId\" > 0)"],["activity_items_target_shape_check","c",true,"CHECK (kind::text <> ''membership_approved''::text OR \"postId\" IS NULL)"]],"indexes":[["activityItems_pkey","CREATE UNIQUE INDEX \"activityItems_pkey\" ON circles_app.\"activityItems\" USING btree (id)",true,true],["activity_items_actor_idx","CREATE INDEX activity_items_actor_idx ON circles_app.\"activityItems\" USING btree (\"actorId\")",true,true],["activity_items_circle_idx","CREATE INDEX activity_items_circle_idx ON circles_app.\"activityItems\" USING btree (\"circleId\")",true,true],["activity_items_post_idx","CREATE INDEX activity_items_post_idx ON circles_app.\"activityItems\" USING btree (\"postId\")",true,true],["activity_items_recipient_id_desc_idx","CREATE INDEX activity_items_recipient_id_desc_idx ON circles_app.\"activityItems\" USING btree (\"recipientId\", id DESC)",true,true],["activity_items_recipient_kind_source_unique","CREATE UNIQUE INDEX activity_items_recipient_kind_source_unique ON circles_app.\"activityItems\" USING btree (\"recipientId\", kind, \"sourceId\")",true,true],["activity_items_recipient_unread_idx","CREATE INDEX activity_items_recipient_unread_idx ON circles_app.\"activityItems\" USING btree (\"recipientId\", id DESC) WHERE (\"readAt\" IS NULL)",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_activity_items_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"circles","columns":[["id","integer",true,"d",null],["ownerId","integer",true,"",null],["name","character varying(140)",true,"",null],["description","text",true,"",null],["category","character varying(80)",true,"",null],["privacy","circles_app.circle_privacy",true,"","''public''::circles_app.circle_privacy"],["image","character varying(2048)",true,"","''''::character varying"],["color","character varying(32)",true,"","''#ED604A''::character varying"],["createdAt","timestamp with time zone",true,"","now()"],["updatedAt","timestamp with time zone",true,"","now()"],["welcomeMessage","text",true,"","''''::text"],["rules","jsonb",true,"","''[]''::jsonb"],["pinnedPostId","integer",false,"",null],["space","character varying(8)",false,"",null]],"constraints":[["circles_home_pinned_post_id_fkey","f",true,"FOREIGN KEY (\"pinnedPostId\") REFERENCES circles_app.posts(id) ON DELETE SET NULL"],["circles_home_pinned_post_id_positive_check","c",true,"CHECK (\"pinnedPostId\" IS NULL OR \"pinnedPostId\" > 0)"],["circles_home_rules_check","c",true,"CHECK (\nCASE\n    WHEN jsonb_typeof(rules) = ''array''::text THEN jsonb_array_length(rules) <= 10 AND NOT jsonb_path_exists(rules, ''$[*]?((((@.type() != \"string\" || @ like_regex \"^.{150}.{150}.\" flag \"s\") || @ like_regex \"[\\r\\n]\") || @ like_regex \"^[\\t-\\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]|[\\t-\\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$\") || @ like_regex \"^[\\t-\\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]*$\")''::jsonpath) AND ((rules ->> 0) IS NULL OR (rules ->> 1) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 2) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 3) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 4) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 0) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 0), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 2) IS NULL OR translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 3) IS NULL OR translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 4) IS NULL OR translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 1) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 1), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 3) IS NULL OR translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 4) IS NULL OR translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 2) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 2), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 4) IS NULL OR translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 3) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 3), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 5) IS NULL OR translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 4) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 4), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 5) IS NULL OR (rules ->> 6) IS NULL OR translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 5) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 5) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 5) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 5), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 6) IS NULL OR (rules ->> 7) IS NULL OR translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 6) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 6) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 6), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 7) IS NULL OR (rules ->> 8) IS NULL OR translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 7) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 7), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text)) AND ((rules ->> 8) IS NULL OR (rules ->> 9) IS NULL OR translate(btrim(rules ->> 8), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text) <> translate(btrim(rules ->> 9), ''ABCDEFGHIJKLMNOPQRSTUVWXYZ''::text, ''abcdefghijklmnopqrstuvwxyz''::text))\n    ELSE false\nEND)"],["circles_home_welcome_message_check","c",true,"CHECK (char_length(\"welcomeMessage\") <= 2000)"],["circles_ownerId_fkey","f",true,"FOREIGN KEY (\"ownerId\") REFERENCES circles_app.users(id) ON DELETE RESTRICT"],["circles_pkey","p",true,"PRIMARY KEY (id)"],["circles_space_check","c",true,"CHECK (space IS NULL OR (space::text = ANY (ARRAY[''teen''::character varying, ''adult''::character varying]::text[])))"]],"indexes":[["circles_category_idx","CREATE INDEX circles_category_idx ON circles_app.circles USING btree (category)",true,true],["circles_owner_idx","CREATE INDEX circles_owner_idx ON circles_app.circles USING btree (\"ownerId\")",true,true],["circles_pkey","CREATE UNIQUE INDEX circles_pkey ON circles_app.circles USING btree (id)",true,true],["circles_space_idx","CREATE INDEX circles_space_idx ON circles_app.circles USING btree (space)",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_circles_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"comments","columns":[["id","integer",true,"d",null],["postId","integer",true,"",null],["authorId","integer",true,"",null],["text","text",true,"",null],["createdAt","timestamp with time zone",true,"","now()"],["updatedAt","timestamp with time zone",true,"","now()"]],"constraints":[["comments_authorId_fkey","f",true,"FOREIGN KEY (\"authorId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"],["comments_pkey","p",true,"PRIMARY KEY (id)"],["comments_postId_fkey","f",true,"FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE CASCADE"]],"indexes":[["comments_pkey","CREATE UNIQUE INDEX comments_pkey ON circles_app.comments USING btree (id)",true,true],["comments_post_created_idx","CREATE INDEX comments_post_created_idx ON circles_app.comments USING btree (\"postId\", \"createdAt\")",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_comments_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"contentTakedowns","columns":[["id","integer",true,"d",null],["targetType","character varying(16)",true,"",null],["targetId","integer",true,"",null],["reason","character varying(500)",true,"",null],["takenDownBy","integer",false,"",null],["createdAt","timestamp with time zone",true,"","now()"],["source","character varying(32)",true,"","''admin''::character varying"],["purgeAfter","timestamp with time zone",true,"","(now() + ''90 days''::interval)"],["purgedAt","timestamp with time zone",false,"",null]],"constraints":[["contentTakedowns_pkey","p",true,"PRIMARY KEY (id)"],["contentTakedowns_takenDownBy_fkey","f",true,"FOREIGN KEY (\"takenDownBy\") REFERENCES circles_app.users(id) ON DELETE SET NULL"],["content_takedowns_purged_after_created_check","c",true,"CHECK (\"purgedAt\" IS NULL OR \"purgedAt\" >= \"createdAt\")"],["content_takedowns_source_check","c",true,"CHECK (source::text = ANY (ARRAY[''admin''::character varying, ''circle_moderation''::character varying, ''moderator_removed''::character varying, ''author_deleted''::character varying]::text[]))"],["content_takedowns_target_type_check","c",true,"CHECK (\"targetType\"::text = ANY (ARRAY[''post''::character varying, ''comment''::character varying, ''message''::character varying, ''live_stream''::character varying, ''story''::character varying]::text[]))"],["content_takedowns_target_unique","u",true,"UNIQUE (\"targetType\", \"targetId\")"]],"indexes":[["contentTakedowns_pkey","CREATE UNIQUE INDEX \"contentTakedowns_pkey\" ON circles_app.\"contentTakedowns\" USING btree (id)",true,true],["content_takedowns_purge_due_idx","CREATE INDEX content_takedowns_purge_due_idx ON circles_app.\"contentTakedowns\" USING btree (\"purgeAfter\") WHERE (\"purgedAt\" IS NULL)",true,true],["content_takedowns_taken_down_by_idx","CREATE INDEX content_takedowns_taken_down_by_idx ON circles_app.\"contentTakedowns\" USING btree (\"takenDownBy\")",true,true],["content_takedowns_target_unique","CREATE UNIQUE INDEX content_takedowns_target_unique ON circles_app.\"contentTakedowns\" USING btree (\"targetType\", \"targetId\")",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_content_takedowns_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"mediaDeletionJobs","columns":[["id","integer",true,"d",null],["storageKey","character varying(1024)",true,"",null],["reason","character varying(32)",true,"",null],["status","character varying(16)",true,"","''pending''::character varying"],["attempts","integer",true,"","0"],["nextAttemptAt","timestamp with time zone",true,"","now()"],["createdAt","timestamp with time zone",true,"","now()"],["confirmedAt","timestamp with time zone",false,"",null]],"constraints":[["mediaDeletionJobs_pkey","p",true,"PRIMARY KEY (id)"]],"indexes":[["mediaDeletionJobs_pkey","CREATE UNIQUE INDEX \"mediaDeletionJobs_pkey\" ON circles_app.\"mediaDeletionJobs\" USING btree (id)",true,true],["media_deletion_jobs_due_idx","CREATE INDEX media_deletion_jobs_due_idx ON circles_app.\"mediaDeletionJobs\" USING btree (status, \"nextAttemptAt\")",true,true],["media_deletion_jobs_storage_key_unique","CREATE UNIQUE INDEX media_deletion_jobs_storage_key_unique ON circles_app.\"mediaDeletionJobs\" USING btree (\"storageKey\")",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_media_deletion_jobs_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"moderationAppeals","columns":[["id","integer",true,"d",null],["caseId","integer",true,"",null],["authorId","integer",false,"",null],["reason","character varying(500)",true,"",null],["status","character varying(16)",true,"","''pending''::character varying"],["createdAt","timestamp with time zone",true,"","now()"],["decidedById","integer",false,"",null],["decidedAt","timestamp with time zone",false,"",null],["decisionNote","character varying(500)",false,"",null]],"constraints":[["moderationAppeals_authorId_fkey","f",true,"FOREIGN KEY (\"authorId\") REFERENCES circles_app.users(id) ON DELETE SET NULL"],["moderationAppeals_caseId_fkey","f",true,"FOREIGN KEY (\"caseId\") REFERENCES circles_app.\"moderationCases\"(id) ON DELETE CASCADE"],["moderationAppeals_decidedById_fkey","f",true,"FOREIGN KEY (\"decidedById\") REFERENCES circles_app.users(id) ON DELETE SET NULL"],["moderationAppeals_pkey","p",true,"PRIMARY KEY (id)"],["moderation_appeals_status_check","c",true,"CHECK (status::text = ANY (ARRAY[''pending''::character varying, ''upheld''::character varying, ''overturned''::character varying]::text[]))"]],"indexes":[["moderationAppeals_pkey","CREATE UNIQUE INDEX \"moderationAppeals_pkey\" ON circles_app.\"moderationAppeals\" USING btree (id)",true,true],["moderation_appeals_author_id_idx","CREATE INDEX moderation_appeals_author_id_idx ON circles_app.\"moderationAppeals\" USING btree (\"authorId\")",true,true],["moderation_appeals_case_unique","CREATE UNIQUE INDEX moderation_appeals_case_unique ON circles_app.\"moderationAppeals\" USING btree (\"caseId\")",true,true],["moderation_appeals_decided_by_id_idx","CREATE INDEX moderation_appeals_decided_by_id_idx ON circles_app.\"moderationAppeals\" USING btree (\"decidedById\")",true,true],["moderation_appeals_status_idx","CREATE INDEX moderation_appeals_status_idx ON circles_app.\"moderationAppeals\" USING btree (status)",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_moderation_appeals_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"moderationCases","columns":[["id","integer",true,"d",null],["circleId","integer",true,"",null],["postId","integer",false,"",null],["sourcePostId","integer",true,"",null],["subjectUserId","integer",false,"",null],["status","character varying(16)",true,"","''open''::character varying"],["reportCount","integer",true,"",null],["reasons","jsonb",true,"","''[]''::jsonb"],["createdAt","timestamp with time zone",true,"","now()"],["lastReportedAt","timestamp with time zone",true,"","now()"],["resolvedAt","timestamp with time zone",false,"",null]],"constraints":[["moderationCases_circleId_fkey","f",true,"FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE CASCADE"],["moderationCases_pkey","p",true,"PRIMARY KEY (id)"],["moderationCases_postId_fkey","f",true,"FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE SET NULL"],["moderationCases_subjectUserId_fkey","f",true,"FOREIGN KEY (\"subjectUserId\") REFERENCES circles_app.users(id) ON DELETE SET NULL"],["moderation_cases_circle_source_post_unique","u",true,"UNIQUE (\"circleId\", \"sourcePostId\")"],["moderation_cases_reasons_array_check","c",true,"CHECK (jsonb_typeof(reasons) = ''array''::text AND jsonb_array_length(reasons) <= 20)"],["moderation_cases_report_count_positive_check","c",true,"CHECK (\"reportCount\" > 0)"],["moderation_cases_source_post_positive_check","c",true,"CHECK (\"sourcePostId\" > 0)"],["moderation_cases_status_check","c",true,"CHECK (status::text = ANY (ARRAY[''open''::character varying, ''kept''::character varying, ''removed''::character varying]::text[]))"]],"indexes":[["moderationCases_pkey","CREATE UNIQUE INDEX \"moderationCases_pkey\" ON circles_app.\"moderationCases\" USING btree (id)",true,true],["moderation_cases_circle_source_post_unique","CREATE UNIQUE INDEX moderation_cases_circle_source_post_unique ON circles_app.\"moderationCases\" USING btree (\"circleId\", \"sourcePostId\")",true,true],["moderation_cases_circle_status_id_idx","CREATE INDEX moderation_cases_circle_status_id_idx ON circles_app.\"moderationCases\" USING btree (\"circleId\", status, id DESC)",true,true],["moderation_cases_post_idx","CREATE INDEX moderation_cases_post_idx ON circles_app.\"moderationCases\" USING btree (\"postId\")",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_moderation_cases_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"postVideoPosters","columns":[["postId","integer",true,"",null],["poster","character varying(2048)",true,"",null],["createdAt","timestamp with time zone",true,"","now()"]],"constraints":[["postVideoPosters_pkey","p",true,"PRIMARY KEY (\"postId\")"],["postVideoPosters_postId_fkey","f",true,"FOREIGN KEY (\"postId\") REFERENCES circles_app.posts(id) ON DELETE CASCADE"],["post_video_posters_poster_check","c",true,"CHECK (poster::text ~~ ''/media/social-encrypted/%''::text)"]],"indexes":[["postVideoPosters_pkey","CREATE UNIQUE INDEX \"postVideoPosters_pkey\" ON circles_app.\"postVideoPosters\" USING btree (\"postId\")",true,true],["post_video_posters_poster_idx","CREATE INDEX post_video_posters_poster_idx ON circles_app.\"postVideoPosters\" USING btree (poster)",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_post_video_posters_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"posts","columns":[["id","integer",true,"d",null],["authorId","integer",true,"",null],["circleId","integer",false,"",null],["text","text",true,"",null],["media","character varying(2048)",false,"",null],["mediaType","circles_app.media_type",true,"","''text''::circles_app.media_type"],["createdAt","timestamp with time zone",true,"","now()"],["updatedAt","timestamp with time zone",true,"","now()"],["space","character varying(8)",false,"",null]],"constraints":[["posts_authorId_fkey","f",true,"FOREIGN KEY (\"authorId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"],["posts_circleId_fkey","f",true,"FOREIGN KEY (\"circleId\") REFERENCES circles_app.circles(id) ON DELETE CASCADE"],["posts_pkey","p",true,"PRIMARY KEY (id)"],["posts_space_check","c",true,"CHECK (space IS NULL OR (space::text = ANY (ARRAY[''teen''::character varying, ''adult''::character varying]::text[])))"]],"indexes":[["posts_author_created_idx","CREATE INDEX posts_author_created_idx ON circles_app.posts USING btree (\"authorId\", \"createdAt\")",true,true],["posts_circle_created_idx","CREATE INDEX posts_circle_created_idx ON circles_app.posts USING btree (\"circleId\", \"createdAt\")",true,true],["posts_created_at_idx","CREATE INDEX posts_created_at_idx ON circles_app.posts USING btree (\"createdAt\")",true,true],["posts_pkey","CREATE UNIQUE INDEX posts_pkey ON circles_app.posts USING btree (id)",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_posts_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"safetyAdminActions","columns":[["id","integer",true,"d",null],["adminId","integer",false,"",null],["action","character varying(16)",true,"",null],["targetType","character varying(16)",true,"",null],["targetId","integer",true,"",null],["reportId","integer",false,"",null],["note","character varying(500)",false,"",null],["createdAt","timestamp with time zone",true,"","now()"]],"constraints":[["safetyAdminActions_adminId_fkey","f",true,"FOREIGN KEY (\"adminId\") REFERENCES circles_app.users(id) ON DELETE SET NULL"],["safetyAdminActions_pkey","p",true,"PRIMARY KEY (id)"],["safety_admin_actions_action_check","c",true,"CHECK (action::text = ANY (ARRAY[''dismiss''::character varying, ''takedown''::character varying, ''restore''::character varying, ''suspend''::character varying, ''unsuspend''::character varying, ''purge''::character varying]::text[]))"]],"indexes":[["safetyAdminActions_pkey","CREATE UNIQUE INDEX \"safetyAdminActions_pkey\" ON circles_app.\"safetyAdminActions\" USING btree (id)",true,true],["safety_admin_actions_admin_id_idx","CREATE INDEX safety_admin_actions_admin_id_idx ON circles_app.\"safetyAdminActions\" USING btree (\"adminId\")",true,true],["safety_admin_actions_target_idx","CREATE INDEX safety_admin_actions_target_idx ON circles_app.\"safetyAdminActions\" USING btree (\"targetType\", \"targetId\")",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_safety_admin_actions_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]},{"name":"socialUploads","columns":[["id","integer",true,"d",null],["userId","integer",true,"",null],["storageKey","character varying(1024)",true,"",null],["url","character varying(2048)",true,"",null],["mimeType","character varying(128)",true,"",null],["bytes","integer",true,"",null],["createdAt","timestamp with time zone",true,"","now()"],["claimedAt","timestamp with time zone",false,"",null],["space","character varying(8)",false,"",null]],"constraints":[["socialUploads_pkey","p",true,"PRIMARY KEY (id)"],["socialUploads_userId_fkey","f",true,"FOREIGN KEY (\"userId\") REFERENCES circles_app.users(id) ON DELETE CASCADE"],["social_uploads_space_check","c",true,"CHECK (space IS NULL OR (space::text = ANY (ARRAY[''teen''::character varying, ''adult''::character varying]::text[])))"],["social_uploads_storage_key_unique","u",true,"UNIQUE (\"storageKey\")"]],"indexes":[["socialUploads_pkey","CREATE UNIQUE INDEX \"socialUploads_pkey\" ON circles_app.\"socialUploads\" USING btree (id)",true,true],["social_uploads_storage_key_unique","CREATE UNIQUE INDEX social_uploads_storage_key_unique ON circles_app.\"socialUploads\" USING btree (\"storageKey\")",true,true],["social_uploads_user_idx","CREATE INDEX social_uploads_user_idx ON circles_app.\"socialUploads\" USING btree (\"userId\")",true,true]],"policies":[["circles_app_deny_anon_authenticated","RESTRICTIVE","{anon,authenticated}","ALL","false","false"],["runtime_social_uploads_policy","PERMISSIVE","{circles_app_runtime}","ALL","true","true"]]}]'::jsonb)
), actual AS (
 SELECT e.item, c.oid, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
 (SELECT jsonb_agg(jsonb_build_array(a.attname,
 CASE WHEN t.typtype='e' THEN tn.nspname||'.'||t.typname ELSE pg_catalog.format_type(a.atttypid,a.atttypmod) END,
 a.attnotnull,a.attidentity,pg_catalog.pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
 JOIN pg_catalog.pg_namespace tn ON tn.oid=t.typnamespace
 LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
 WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped) AS columns,
 (SELECT jsonb_agg(jsonb_build_array(k.conname,k.contype,k.convalidated,pg_catalog.pg_get_constraintdef(k.oid,true)) ORDER BY k.conname)
 FROM pg_catalog.pg_constraint k WHERE k.conrelid=c.oid) AS constraints,
 (SELECT jsonb_agg(jsonb_build_array(i.relname,pg_catalog.pg_get_indexdef(x.indexrelid),x.indisvalid,x.indisready) ORDER BY i.relname)
 FROM pg_catalog.pg_index x JOIN pg_catalog.pg_class i ON i.oid=x.indexrelid WHERE x.indrelid=c.oid) AS indexes,
 (SELECT jsonb_agg(jsonb_build_array(p.policyname,p.permissive,p.roles::text,p.cmd,p.qual,p.with_check) ORDER BY p.policyname)
 FROM pg_catalog.pg_policies p WHERE p.schemaname='circles_app' AND p.tablename=c.relname
 AND (p.roles @> ARRAY['circles_app_runtime']::name[] OR p.roles @> ARRAY['public']::name[]
 OR p.policyname='circles_app_deny_anon_authenticated'
 OR EXISTS (SELECT 1 FROM unnest(p.roles) r WHERE r<>'public' AND pg_catalog.pg_has_role('circles_app_runtime',r,'MEMBER')))) AS policies
 FROM expected e LEFT JOIN pg_catalog.pg_class c ON c.oid=pg_catalog.to_regclass(format('circles_app.%I',e.item->>'name'))
)
SELECT COALESCE((SELECT bool_and(oid IS NOT NULL AND relkind='r' AND relrowsecurity AND relforcerowsecurity
 AND columns=item->'columns' AND constraints=item->'constraints' AND indexes=item->'indexes' AND policies=item->'policies') FROM actual),false)
 AND EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='circles_app_runtime' AND NOT rolsuper AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb)
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname='circles_app_runtime'))
 AND pg_catalog.has_schema_privilege('circles_app_runtime','circles_app','USAGE')
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."circles"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."circles"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."circles"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."circles"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationCases"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationCases"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationCases"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationCases"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."posts"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."posts"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."posts"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."posts"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."comments"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."comments"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."comments"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."comments"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."socialUploads"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."socialUploads"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."socialUploads"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."socialUploads"'),'DELETE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems"'),'SELECT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems"'),'INSERT'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems"'),'UPDATE'),false)
 AND COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems"'),'DELETE'),false)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."circles"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."circles"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."circles"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."circles"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."circles"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."circles"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."circles"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."circles"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."circles"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."circles"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."circles"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."circles"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."contentTakedowns"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."moderationAppeals"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'UPDATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'DELETE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."safetyAdminActions"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationCases"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationCases"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationCases"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationCases"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."moderationCases"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."moderationCases"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."moderationCases"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."moderationCases"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."moderationCases"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."moderationCases"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."moderationCases"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."moderationCases"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."posts"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."posts"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."posts"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."posts"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."posts"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."posts"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."posts"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."posts"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."posts"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."posts"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."posts"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."posts"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."comments"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."comments"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."comments"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."comments"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."comments"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."comments"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."comments"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."comments"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."comments"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."comments"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."comments"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."comments"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."postVideoPosters"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."mediaDeletionJobs"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."socialUploads"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."socialUploads"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."socialUploads"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."socialUploads"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."socialUploads"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."socialUploads"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."socialUploads"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."socialUploads"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."socialUploads"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."socialUploads"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."socialUploads"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."socialUploads"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems"'),'TRUNCATE'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems"'),'REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems"'),'TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems"'),'MAINTAIN'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('public',pg_catalog.to_regclass('circles_app."activityItems"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('public',pg_catalog.to_regclass('circles_app."activityItems"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('anon',pg_catalog.to_regclass('circles_app."activityItems"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('anon',pg_catalog.to_regclass('circles_app."activityItems"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('authenticated',pg_catalog.to_regclass('circles_app."activityItems"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('authenticated',pg_catalog.to_regclass('circles_app."activityItems"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND NOT COALESCE(pg_catalog.has_any_column_privilege('service_role',pg_catalog.to_regclass('circles_app."activityItems"'),'SELECT,INSERT,UPDATE,REFERENCES'),true)
 AND NOT COALESCE(pg_catalog.has_table_privilege('service_role',pg_catalog.to_regclass('circles_app."activityItems"'),'DELETE,TRUNCATE,TRIGGER'),true)
 AND COALESCE(pg_catalog.has_sequence_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."contentTakedowns_id_seq"'),'USAGE'),false)
 AND COALESCE(pg_catalog.has_sequence_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."moderationAppeals_id_seq"'),'USAGE'),false)
 AND COALESCE(pg_catalog.has_sequence_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."safetyAdminActions_id_seq"'),'USAGE'),false)
 AND COALESCE(pg_catalog.has_sequence_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."mediaDeletionJobs_id_seq"'),'USAGE'),false)
 AND COALESCE(pg_catalog.has_sequence_privilege('circles_app_runtime',pg_catalog.to_regclass('circles_app."activityItems_id_seq"'),'USAGE'),false)
 AND (SELECT jsonb_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_catalog.pg_enum e WHERE e.enumtypid=pg_catalog.to_regtype('circles_app.media_type'))='["text", "photo", "video"]'::jsonb
 AS ready LIMIT 1

 ) q;
 IF ready IS DISTINCT FROM true THEN RAISE EXCEPTION 'G11 exact fresh source hold consumer catalog/privileges required'; END IF;
END;
$exact_consumer_preflight$;

-- Narrow delta if optional historical hold001 was absent. If present its exact
-- broader predecessor grants must be reviewed by parent, not silently tolerated.
GRANT SELECT (id,"targetType","targetId",source,"createdAt","purgeAfter","purgedAt")
 ON circles_app."contentTakedowns" TO circles_admin_native_executor;
GRANT DELETE ON circles_app."contentTakedowns" TO circles_admin_native_executor;
GRANT SELECT (id,"caseId",status) ON circles_app."moderationAppeals" TO circles_admin_native_executor;
CREATE POLICY circles_admin_g11_hold_delete ON circles_app."contentTakedowns"
 FOR DELETE TO circles_admin_native_executor USING (true);
DO $ownership_setup$
BEGIN
  PERFORM set_config('circles_admin.g11_principal',current_user,true);
  PERFORM set_config('circles_admin.g11_had_set',pg_has_role(current_user,'circles_admin_native_executor','SET')::text,true);
  PERFORM set_config('circles_admin.g11_had_member',pg_has_role(current_user,'circles_admin_native_executor','MEMBER')::text,true);
  IF NOT pg_has_role(current_user,'circles_admin_native_executor','SET') THEN
    EXECUTE format('GRANT circles_admin_native_executor TO %I WITH SET TRUE, INHERIT FALSE',current_user);
  END IF;
  GRANT CREATE ON SCHEMA circles_admin TO circles_admin_native_executor;
END;
$ownership_setup$;
SELECT set_config('role','circles_admin_native_executor',true);
CREATE OR REPLACE FUNCTION circles_admin.native_assert_replay(
  p_operator_id uuid,p_open_id text,p_fingerprint text,p_app_id text,p_action text,p_target_id integer,p_circle_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE v_actor record; v_role text; v_subject integer;
BEGIN
  SELECT * INTO v_actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_fingerprint,p_app_id);
  IF NOT circles_admin.supabase_session_allowed(p_fingerprint) THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
  END IF;
  IF v_actor.operator_role='analyst' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current mutation role required'; END IF;
  -- This helper proves CURRENT authority only. Its unchanged signature has no
  -- request/digest: parent MUST first match the bound audit action/target/digest.
  -- A receipt acknowledges past effects; never re-remove/reinstate/restore here.
  IF p_action IN ('user.suspend','user.unsuspend','post.takedown','post.restore') THEN
    IF v_actor.operator_role NOT IN ('owner','admin') OR v_actor.source_role<>'admin' THEN
      RAISE EXCEPTION 'NATIVE_FORBIDDEN current console/source platform authority required';
    END IF;
    IF p_target_id IS NULL OR p_target_id<1 OR p_circle_id IS NOT NULL THEN
      RAISE EXCEPTION 'NATIVE_BAD_REQUEST positive standalone safety target required';
    END IF;
    RETURN;
  END IF;
  IF p_action='profile.correct' THEN
    IF v_actor.operator_role NOT IN ('owner','admin') OR p_target_id=v_actor.source_user_id
      OR EXISTS (SELECT 1 FROM circles_app.users u WHERE u.id=p_target_id AND (u.role='admin'
        OR EXISTS (SELECT 1 FROM circles_admin.operators o WHERE o.open_id=u."openId" AND o.status='active')))
      THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN protected profile'; END IF;
    RETURN;
  ELSIF p_action='stream.forceEnd' THEN
    IF v_actor.operator_role NOT IN ('owner','admin') OR v_actor.source_role<>'admin'
      THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current source platform authority required'; END IF;
    RETURN;
  ELSIF p_action NOT IN ('circle.home','circle.pin','membership.approve','membership.role','membership.remove','moderation.resolve') THEN
    RAISE EXCEPTION 'NATIVE_BAD_REQUEST unknown replay action';
  END IF;
  PERFORM 1 FROM circles_app.circles WHERE id=p_circle_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN authorized scope unavailable'; END IF;
  SELECT role::text INTO v_role FROM circles_app.memberships WHERE "circleId"=p_circle_id AND "userId"=v_actor.source_user_id;
  IF v_role IS NULL OR v_role NOT IN ('owner','moderator') OR (p_action='membership.role' AND v_role<>'owner')
    THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current circle authority required'; END IF;
  IF p_action='moderation.resolve' THEN
    SELECT "subjectUserId" INTO v_subject FROM circles_app."moderationCases" WHERE id=p_target_id AND "circleId"=p_circle_id;
    IF NOT FOUND OR v_subject=v_actor.source_user_id THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN current case authority required'; END IF;
  ELSIF p_action IN ('membership.role','membership.remove') AND p_target_id=v_actor.source_user_id THEN
    RAISE EXCEPTION 'NATIVE_FORBIDDEN self membership action';
  END IF;
END;
$$;
CREATE OR REPLACE FUNCTION circles_admin.native_post_restore(
 p_operator_id uuid,p_open_id text,p_session_fingerprint text,p_app_id text,
 p_request_id uuid,p_request_digest text,p_note text,p_post_id integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,circles_admin,circles_app AS $$
DECLARE actor record; prior record; held record;
 trim_chars constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
 note_text text := btrim(p_note,trim_chars);
BEGIN
 SELECT * INTO actor FROM circles_admin.native_require_actor(p_operator_id,p_open_id,p_session_fingerprint,p_app_id);
 IF actor.operator_role NOT IN ('owner','admin') OR actor.source_role<>'admin' THEN
   RAISE EXCEPTION 'NATIVE_FORBIDDEN current console owner/admin and source platform admin required';
 END IF;
 IF p_request_id IS NULL OR p_request_digest IS NULL OR p_request_digest !~ '^[a-f0-9]{64}$'
   OR p_note IS NULL OR char_length(note_text) NOT BETWEEN 5 AND 500 OR p_post_id IS NULL OR p_post_id<1 THEN
   RAISE EXCEPTION 'NATIVE_BAD_REQUEST valid request, positive target and 5-500 code-point note required';
 END IF;
 IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
   RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
 END IF;
 SELECT action,target_kind,target_id,request_digest,note INTO prior FROM circles_admin.audit
 WHERE actor_operator_id=p_operator_id AND request_id=p_request_id;
 IF FOUND THEN
   IF prior.action IS DISTINCT FROM 'post.restore' OR prior.target_kind IS DISTINCT FROM 'post'
     OR prior.target_id IS DISTINCT FROM p_post_id::text OR prior.request_digest IS DISTINCT FROM p_request_digest
     OR prior.note IS DISTINCT FROM note_text THEN RAISE EXCEPTION 'NATIVE_CONFLICT request payload collision'; END IF;
   RETURN;
 END IF;
 PERFORM 1 FROM circles_app."moderationCases" WHERE "postId"=p_post_id OR "sourcePostId"=p_post_id ORDER BY id FOR UPDATE;
 PERFORM 1 FROM circles_app."moderationAppeals" a JOIN circles_app."moderationCases" c ON c.id=a."caseId"
   WHERE c."postId"=p_post_id OR c."sourcePostId"=p_post_id ORDER BY a.id FOR UPDATE OF a;
 SELECT source,"purgedAt" INTO held FROM circles_app."contentTakedowns"
 WHERE "targetType"='post' AND "targetId"=p_post_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_NOT_FOUND post is not removed'; END IF;
 IF held."purgedAt" IS NOT NULL THEN RAISE EXCEPTION 'NATIVE_CONFLICT permanently purged post cannot be restored'; END IF;
 IF held.source='author_deleted' THEN RAISE EXCEPTION 'NATIVE_FORBIDDEN author-deleted post cannot be restored'; END IF;
 PERFORM 1 FROM circles_app.posts WHERE id=p_post_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'NATIVE_CONFLICT missing post cannot be restored'; END IF;
 IF NOT circles_admin.supabase_session_allowed(p_session_fingerprint) THEN
   RAISE EXCEPTION 'NATIVE_FORBIDDEN current provider-bound session required';
 END IF;
 DELETE FROM circles_app."contentTakedowns" WHERE "targetType"='post' AND "targetId"=p_post_id;
 INSERT INTO circles_app."safetyAdminActions"("adminId",action,"targetType","targetId","reportId",note)
 VALUES(actor.source_user_id,'restore','post',p_post_id,NULL,note_text);
 PERFORM circles_admin.native_append_audit(p_operator_id,actor.operator_name,actor.operator_role,actor.source_user_id,
 p_request_id,p_request_digest,'post.restore','post',p_post_id::text,note_text,
 jsonb_build_object('postId',p_post_id,'liftedSource',held.source));
END;
$$;
CREATE OR REPLACE FUNCTION circles_admin.native_post_removal_hold(p_post_id integer)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, circles_admin, circles_app AS $$
  SELECT jsonb_build_object(
    'source', t.source,
    'removedAt', t."createdAt",
    'purgeAfter', t."purgeAfter",
    'purgedAt', t."purgedAt",
    'appealPending', EXISTS (
      SELECT 1 FROM circles_app."moderationAppeals" a
      JOIN circles_app."moderationCases" c ON c.id = a."caseId"
      WHERE a.status = 'pending'
        AND (c."postId" = p_post_id OR c."sourcePostId" = p_post_id)
    )
  )
  FROM circles_app."contentTakedowns" t
  WHERE t."targetType" = 'post' AND t."targetId" = p_post_id;
$$;


REVOKE ALL ON FUNCTION circles_admin.native_assert_replay(uuid,text,text,text,text,integer,integer),
 circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer),
 circles_admin.native_post_removal_hold(integer) FROM PUBLIC,anon,authenticated,service_role,circles_app_runtime,circles_admin_runtime;
GRANT EXECUTE ON FUNCTION circles_admin.native_assert_replay(uuid,text,text,text,text,integer,integer),
 circles_admin.native_post_restore(uuid,text,text,text,uuid,text,text,integer),
 circles_admin.native_post_removal_hold(integer) TO circles_admin_runtime;
SELECT set_config('role',current_setting('circles_admin.g11_principal'),true);
DO $ownership_cleanup$
BEGIN
  REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_native_executor;
  IF current_setting('circles_admin.g11_had_set')='false' THEN
    IF current_setting('circles_admin.g11_had_member')='true' THEN
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I GRANTED BY %I',current_user,current_user);
    ELSE
      EXECUTE format('REVOKE circles_admin_native_executor FROM %I',current_user);
    END IF;
  END IF;
END;
$ownership_cleanup$;
DO $postflight$
DECLARE p record; executor oid := 'circles_admin_native_executor'::regrole; runtime oid := 'circles_admin_runtime'::regrole;
BEGIN
  IF has_schema_privilege(executor,'circles_admin','CREATE') OR pg_has_role(runtime,executor,'MEMBER')
    OR pg_has_role(runtime,executor,'SET') OR pg_has_role(current_user,executor,'SET') THEN
    RAISE EXCEPTION 'G11 transient ownership cleanup failed';
  END IF;
  FOR p IN SELECT q.* FROM pg_catalog.pg_proc q JOIN pg_catalog.pg_namespace n ON n.oid=q.pronamespace
    WHERE n.nspname='circles_admin' AND q.proname IN ('native_assert_replay','native_post_restore','native_post_removal_hold') LOOP
    IF p.proowner<>executor OR NOT p.prosecdef OR has_function_privilege('public',p.oid,'EXECUTE')
      OR NOT has_function_privilege(runtime,p.oid,'EXECUTE')
      OR NOT ('search_path=pg_catalog, circles_admin, circles_app'=ANY(p.proconfig))
      OR EXISTS (SELECT 1 FROM pg_catalog.aclexplode(p.proacl) a WHERE a.grantee NOT IN (executor,runtime)) THEN
      RAISE EXCEPTION 'G11 function seal failed: %',p.proname;
    END IF;
  END LOOP;
END;
$postflight$;
COMMIT;
