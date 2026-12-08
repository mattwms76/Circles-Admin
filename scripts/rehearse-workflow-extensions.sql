-- Assertions for drizzle/migrations/0014_admin_workflow_extensions.sql, run by
-- rehearse-workflow-extensions.sh against a disposable local cluster only.
\set ON_ERROR_STOP on
SET client_min_messages = warning;

CREATE SCHEMA rehearsal;
GRANT USAGE ON SCHEMA rehearsal TO PUBLIC;
-- Runs `stmt` and requires it to fail with the given SQLSTATE class prefix.
CREATE FUNCTION rehearsal.expect_error(label text, stmt text, state text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE stmt;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE LIKE state || '%' THEN RETURN; END IF;
    RAISE EXCEPTION 'FAIL % : expected % but got % (%)', label, state, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL % : statement succeeded but should have failed with %', label, state;
END $$;
-- Runs `stmt` and requires it to affect exactly `n` rows.
CREATE FUNCTION rehearsal.expect_rows(label text, stmt text, n int)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE got int;
BEGIN
  EXECUTE stmt;
  GET DIAGNOSTICS got = ROW_COUNT;
  IF got <> n THEN RAISE EXCEPTION 'FAIL % : expected % rows, got %', label, n, got; END IF;
END $$;
CREATE FUNCTION rehearsal.bind(op text) RETURNS void LANGUAGE sql AS
  $$ SELECT pg_catalog.set_config('circles_admin.operator_id', op, false) $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA rehearsal TO PUBLIC;

\set owner   '11111111-1111-4111-8111-111111111111'
\set admin   '22222222-2222-4222-8222-222222222222'
\set mod     '33333333-3333-4333-8333-333333333333'
\set analyst '44444444-4444-4444-8444-444444444444'
\set revoked '55555555-5555-4555-8555-555555555555'

INSERT INTO circles_admin.operators (id, name, email, open_id, role, status) VALUES
  (:'owner','Olive','o@example.invalid','o','owner','active'),
  (:'admin','Ada','a@example.invalid','a','admin','active'),
  (:'mod','Moe','m@example.invalid','m','moderator','active'),
  (:'analyst','Ann','n@example.invalid','n','analyst','active'),
  (:'revoked','Rex','r@example.invalid','r','moderator','revoked');

SET ROLE circles_admin_runtime;

-- ---- no operator bound: everything fails closed --------------------------
SELECT rehearsal.bind('');
SELECT rehearsal.expect_rows('unbound notes read', 'SELECT 1 FROM circles_admin.operator_notes', 0);
SELECT rehearsal.expect_error('unbound note insert',
  $$INSERT INTO circles_admin.operator_notes VALUES (gen_random_uuid(),'user','1','x',$$ || quote_literal(:'mod') || $$, now())$$, '42501');

-- ---- notes ---------------------------------------------------------------
SELECT rehearsal.bind(:'mod');
INSERT INTO circles_admin.operator_notes (id, subject_kind, subject_id, body, author_operator_id)
  VALUES (gen_random_uuid(), 'user', '42', 'First note', :'mod');
SELECT rehearsal.expect_error('note authored as someone else',
  format($$INSERT INTO circles_admin.operator_notes (id,subject_kind,subject_id,body,author_operator_id) VALUES (gen_random_uuid(),'user','42','spoof',%L)$$, :'admin'), '42501');
SELECT rehearsal.expect_error('note bad subject id',
  format($$INSERT INTO circles_admin.operator_notes (id,subject_kind,subject_id,body,author_operator_id) VALUES (gen_random_uuid(),'user','0','x',%L)$$, :'mod'), '23514');
SELECT rehearsal.expect_error('note blank body',
  format($$INSERT INTO circles_admin.operator_notes (id,subject_kind,subject_id,body,author_operator_id) VALUES (gen_random_uuid(),'user','42','   ',%L)$$, :'mod'), '23514');
SELECT rehearsal.expect_error('note update denied', $$UPDATE circles_admin.operator_notes SET body='edited'$$, '42501');
SELECT rehearsal.expect_error('note delete denied', $$DELETE FROM circles_admin.operator_notes$$, '42501');
SELECT rehearsal.bind(:'analyst');
SELECT rehearsal.expect_rows('analyst reads notes', 'SELECT 1 FROM circles_admin.operator_notes', 1);
SELECT rehearsal.expect_error('analyst cannot write note',
  format($$INSERT INTO circles_admin.operator_notes (id,subject_kind,subject_id,body,author_operator_id) VALUES (gen_random_uuid(),'user','42','x',%L)$$, :'analyst'), '42501');
SELECT rehearsal.bind(:'revoked');
SELECT rehearsal.expect_rows('revoked operator reads nothing', 'SELECT 1 FROM circles_admin.operator_notes', 0);
SELECT rehearsal.expect_error('revoked operator cannot write',
  format($$INSERT INTO circles_admin.operator_notes (id,subject_kind,subject_id,body,author_operator_id) VALUES (gen_random_uuid(),'user','42','x',%L)$$, :'revoked'), '42501');

-- ---- reason templates ----------------------------------------------------
SELECT rehearsal.bind(:'mod');
SELECT rehearsal.expect_error('moderator cannot create reason',
  format($$INSERT INTO circles_admin.reason_templates (id,kind,title,body,created_by) VALUES (gen_random_uuid(),'removal','Spam','Spam.',%L)$$, :'mod'), '42501');
SELECT rehearsal.bind(:'admin');
INSERT INTO circles_admin.reason_templates (id,kind,title,body,created_by)
  VALUES ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','removal','Spam','Promotional spam.', :'admin');
SELECT rehearsal.expect_error('duplicate reason title',
  format($$INSERT INTO circles_admin.reason_templates (id,kind,title,body,created_by) VALUES (gen_random_uuid(),'removal','Spam','Other.',%L)$$, :'admin'), '23505');
SELECT rehearsal.expect_error('unknown reason kind',
  format($$INSERT INTO circles_admin.reason_templates (id,kind,title,body,created_by) VALUES (gen_random_uuid(),'ban','X','Y',%L)$$, :'admin'), '23514');
SELECT rehearsal.expect_rows('admin updates reason', $$UPDATE circles_admin.reason_templates SET active=false WHERE title='Spam'$$, 1);
SELECT rehearsal.bind(:'mod');
SELECT rehearsal.expect_rows('moderator reads reasons', 'SELECT 1 FROM circles_admin.reason_templates', 1);
SELECT rehearsal.expect_rows('moderator cannot update reason', $$UPDATE circles_admin.reason_templates SET active=true$$, 0);
SELECT rehearsal.expect_error('reasons cannot be deleted', $$DELETE FROM circles_admin.reason_templates$$, '42501');

-- ---- appeal reviews ------------------------------------------------------
SELECT rehearsal.bind(:'mod');
INSERT INTO circles_admin.appeal_reviews (id, post_id, reviewer_operator_id, stance, note)
  VALUES (gen_random_uuid(), '9', :'mod', 'restore', 'Looks fine');
SELECT rehearsal.expect_error('same reviewer twice',
  format($$INSERT INTO circles_admin.appeal_reviews (id,post_id,reviewer_operator_id,stance,note) VALUES (gen_random_uuid(),'9',%L,'keep','changed my mind')$$, :'mod'), '23505');
SELECT rehearsal.expect_error('review as another operator',
  format($$INSERT INTO circles_admin.appeal_reviews (id,post_id,reviewer_operator_id,stance,note) VALUES (gen_random_uuid(),'9',%L,'keep','spoof')$$, :'admin'), '42501');
SELECT rehearsal.expect_error('unknown stance',
  format($$INSERT INTO circles_admin.appeal_reviews (id,post_id,reviewer_operator_id,stance,note) VALUES (gen_random_uuid(),'10',%L,'ban','x')$$, :'mod'), '23514');
SELECT rehearsal.bind(:'admin');
INSERT INTO circles_admin.appeal_reviews (id, post_id, reviewer_operator_id, stance, note)
  VALUES (gen_random_uuid(), '9', :'admin', 'restore', 'Agree');
SELECT rehearsal.expect_rows('admin sees both reviews', $$SELECT 1 FROM circles_admin.appeal_reviews WHERE post_id='9'$$, 2);
SELECT rehearsal.expect_error('review update denied', $$UPDATE circles_admin.appeal_reviews SET stance='keep'$$, '42501');
SELECT rehearsal.bind(:'analyst');
SELECT rehearsal.expect_rows('analyst sees no reviews', 'SELECT 1 FROM circles_admin.appeal_reviews', 0);
SELECT rehearsal.expect_error('analyst cannot review',
  format($$INSERT INTO circles_admin.appeal_reviews (id,post_id,reviewer_operator_id,stance,note) VALUES (gen_random_uuid(),'11',%L,'keep','x')$$, :'analyst'), '42501');

-- ---- watchlist -----------------------------------------------------------
SELECT rehearsal.bind(:'admin');
INSERT INTO circles_admin.watchlist_terms (id, term, created_by) VALUES (gen_random_uuid(), 'free money', :'admin');
SELECT rehearsal.expect_error('uppercase term refused',
  format($$INSERT INTO circles_admin.watchlist_terms (id,term,created_by) VALUES (gen_random_uuid(),'Loud',%L)$$, :'admin'), '23514');
SELECT rehearsal.expect_error('one character term refused',
  format($$INSERT INTO circles_admin.watchlist_terms (id,term,created_by) VALUES (gen_random_uuid(),'a',%L)$$, :'admin'), '23514');
SELECT rehearsal.expect_error('duplicate term',
  format($$INSERT INTO circles_admin.watchlist_terms (id,term,created_by) VALUES (gen_random_uuid(),'free money',%L)$$, :'admin'), '23505');
SELECT rehearsal.bind(:'mod');
SELECT rehearsal.expect_rows('moderator reads watchlist', 'SELECT 1 FROM circles_admin.watchlist_terms', 1);
SELECT rehearsal.expect_error('moderator cannot add term',
  format($$INSERT INTO circles_admin.watchlist_terms (id,term,created_by) VALUES (gen_random_uuid(),'other',%L)$$, :'mod'), '42501');
SELECT rehearsal.expect_rows('moderator cannot delete term', 'DELETE FROM circles_admin.watchlist_terms', 0);
SELECT rehearsal.bind(:'admin');
SELECT rehearsal.expect_rows('admin deletes term', 'DELETE FROM circles_admin.watchlist_terms', 1);

-- ---- announcements -------------------------------------------------------
SELECT rehearsal.bind(:'admin');
SELECT rehearsal.expect_error('admin cannot announce',
  format($$INSERT INTO circles_admin.announcements (id,title,body,severity,starts_at,ends_at,created_by) VALUES (gen_random_uuid(),'T','B','info',now(),now()+interval '1 day',%L)$$, :'admin'), '42501');
SELECT rehearsal.bind(:'owner');
INSERT INTO circles_admin.announcements (id,title,body,severity,starts_at,ends_at,created_by)
  VALUES ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','Maintenance','Brief downtime.','warning', now()-interval '1 hour', now()+interval '1 day', :'owner');
INSERT INTO circles_admin.announcements (id,title,body,severity,starts_at,ends_at,created_by)
  VALUES (gen_random_uuid(),'Later','Not yet.','info', now()+interval '2 days', now()+interval '3 days', :'owner');
SELECT rehearsal.expect_error('window over 90 days',
  format($$INSERT INTO circles_admin.announcements (id,title,body,severity,starts_at,ends_at,created_by) VALUES (gen_random_uuid(),'T','B','info',now(),now()+interval '91 days',%L)$$, :'owner'), '23514');
SELECT rehearsal.expect_error('end before start',
  format($$INSERT INTO circles_admin.announcements (id,title,body,severity,starts_at,ends_at,created_by) VALUES (gen_random_uuid(),'T','B','info',now(),now()-interval '1 day',%L)$$, :'owner'), '23514');
SELECT rehearsal.expect_error('only withdrawn_at is updatable', $$UPDATE circles_admin.announcements SET title='changed'$$, '42501');
SELECT rehearsal.expect_error('announcements are not deletable', $$DELETE FROM circles_admin.announcements$$, '42501');
SELECT rehearsal.bind(:'admin');
SELECT rehearsal.expect_rows('admin cannot withdraw', $$UPDATE circles_admin.announcements SET withdrawn_at=now()$$, 0);
RESET ROLE;

-- The mobile reader returns exactly the active, un-withdrawn notice.
SET ROLE circles_app_runtime;
DO $$ BEGIN
  IF jsonb_array_length(circles_admin.read_active_announcements()) <> 1 THEN
    RAISE EXCEPTION 'FAIL mobile reader should see exactly one active announcement';
  END IF;
  IF circles_admin.read_active_announcements() -> 0 ->> 'title' <> 'Maintenance' THEN
    RAISE EXCEPTION 'FAIL mobile reader returned the wrong announcement';
  END IF;
  IF (circles_admin.read_active_announcements() -> 0) ? 'created_by' THEN
    RAISE EXCEPTION 'FAIL mobile reader leaked an operator id';
  END IF;
END $$;
SELECT rehearsal.expect_error('mobile role has no table access', 'SELECT 1 FROM circles_admin.announcements', '42501');
RESET ROLE;
SET ROLE circles_admin_runtime;
SELECT rehearsal.expect_error('admin runtime cannot call the mobile reader', 'SELECT circles_admin.read_active_announcements()', '42501');
SELECT rehearsal.bind(:'owner');
SELECT rehearsal.expect_rows('owner withdraws', $$UPDATE circles_admin.announcements SET withdrawn_at=now() WHERE id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$, 1);
RESET ROLE;
SET ROLE circles_app_runtime;
DO $$ BEGIN
  IF jsonb_array_length(circles_admin.read_active_announcements()) <> 0 THEN
    RAISE EXCEPTION 'FAIL a withdrawn announcement must disappear from the mobile reader';
  END IF;
END $$;
RESET ROLE;

-- ---- preferences ---------------------------------------------------------
SET ROLE circles_admin_runtime;
SELECT rehearsal.bind(:'mod');
INSERT INTO circles_admin.operator_preferences (operator_id, prefs) VALUES (:'mod', '{"density":"compact"}');
SELECT rehearsal.expect_error('prefs for someone else',
  format($$INSERT INTO circles_admin.operator_preferences (operator_id, prefs) VALUES (%L,'{}')$$, :'admin'), '42501');
SELECT rehearsal.expect_error('prefs must be an object', format($$UPDATE circles_admin.operator_preferences SET prefs='[]' WHERE operator_id=%L$$, :'mod'), '23514');
SELECT rehearsal.expect_error('prefs are bounded', format($$UPDATE circles_admin.operator_preferences SET prefs=jsonb_build_object('x', repeat('a',3000)) WHERE operator_id=%L$$, :'mod'), '23514');
SELECT rehearsal.expect_rows('own prefs update', format($$UPDATE circles_admin.operator_preferences SET prefs='{"density":"comfortable"}' WHERE operator_id=%L$$, :'mod'), 1);
SELECT rehearsal.bind(:'admin');
SELECT rehearsal.expect_rows('cannot read another operators prefs', 'SELECT 1 FROM circles_admin.operator_preferences', 0);
SELECT rehearsal.expect_rows('cannot update another operators prefs', $$UPDATE circles_admin.operator_preferences SET prefs='{}'$$, 0);
SELECT rehearsal.expect_error('prefs not deletable', 'DELETE FROM circles_admin.operator_preferences', '42501');
RESET ROLE;

-- ---- append-only holds even for the owner --------------------------------
SET ROLE postgres;
SELECT rehearsal.expect_error('owner cannot edit a note', $$UPDATE circles_admin.operator_notes SET body='x'$$, 'P0001');
SELECT rehearsal.expect_error('owner cannot delete a review', $$DELETE FROM circles_admin.appeal_reviews$$, 'P0001');
RESET ROLE;

-- ---- source appeal status: one word, newest appeal, no identity ----------
SET ROLE postgres;
INSERT INTO circles_app."moderationCases" (id, "postId") VALUES (1, 9), (2, 9), (3, 10);
INSERT INTO circles_app."moderationAppeals"
  (id, "caseId", "authorId", reason, status, "createdAt", "decidedById", "decisionNote")
VALUES
  (1, 1, 77, 'please restore', 'pending', now() - interval '2 days', NULL, NULL),
  (2, 2, 77, 'still wrong', 'upheld', now() - interval '1 day', 5, 'kept'),
  (3, 3, 88, 'secret', 'leaked', now(), 9, 'note');
RESET ROLE;
SET ROLE circles_admin_runtime;
DO $$ BEGIN
  IF circles_admin.read_post_appeal_status(9) IS DISTINCT FROM 'upheld' THEN
    RAISE EXCEPTION 'FAIL newest appeal status should be upheld';
  END IF;
  IF circles_admin.read_post_appeal_status(10) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL a status outside the allowed set must be ignored';
  END IF;
  IF circles_admin.read_post_appeal_status(11) IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL a post with no appeal must read as null';
  END IF;
  IF pg_catalog.pg_get_functiondef('circles_admin.read_post_appeal_status(integer)'::pg_catalog.regprocedure)
       ~ 'authorId|decidedById|decisionNote' THEN
    RAISE EXCEPTION 'FAIL appeal reader selects an identity column';
  END IF;
END $$;
RESET ROLE;
SET ROLE circles_app_runtime;
SELECT rehearsal.expect_error('app runtime cannot read appeal status', 'SELECT circles_admin.read_post_appeal_status(9)', '42501');
RESET ROLE;
SET ROLE circles_admin_native_executor;
SELECT rehearsal.expect_error('native executor cannot read appeal status', 'SELECT circles_admin.read_post_appeal_status(9)', '42501');
RESET ROLE;

-- ---- no table is reachable by PUBLIC or API roles -----------------------
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT t.table_name, g.grantee FROM information_schema.tables t
    JOIN information_schema.role_table_grants g
      ON g.table_schema = t.table_schema AND g.table_name = t.table_name
    WHERE t.table_schema = 'circles_admin'
      AND t.table_name IN ('operator_notes','reason_templates','appeal_reviews','watchlist_terms','announcements','operator_preferences')
      AND g.grantee IN ('PUBLIC','anon','authenticated','service_role','circles_admin_native_executor','circles_app_runtime')
  LOOP
    RAISE EXCEPTION 'FAIL % is granted to %', r.table_name, r.grantee;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='circles_admin'
      AND c.relname IN ('operator_notes','reason_templates','appeal_reviews','watchlist_terms','announcements','operator_preferences')
      AND NOT (c.relrowsecurity AND c.relforcerowsecurity)
  ) THEN RAISE EXCEPTION 'FAIL a workflow table lacks FORCE ROW LEVEL SECURITY'; END IF;
  FOR r IN
    SELECT policyname, coalesce(qual,'') || ' ' || coalesce(with_check,'') AS body FROM pg_policies
    WHERE schemaname='circles_admin'
      AND tablename IN ('operator_notes','reason_templates','appeal_reviews','watchlist_terms','announcements','operator_preferences')
      AND (coalesce(qual,'') || ' ' || coalesce(with_check,'')) ~ 'current_setting'
      AND (coalesce(qual,'') || ' ' || coalesce(with_check,'')) !~ '\(\s*SELECT\s+current_setting\('
  LOOP
    RAISE EXCEPTION 'FAIL policy % evaluates current_setting() per row: %', r.policyname, r.body;
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_constraint c
    WHERE c.contype = 'f'
      AND c.conrelid IN (
        'circles_admin.operator_notes'::regclass, 'circles_admin.reason_templates'::regclass,
        'circles_admin.appeal_reviews'::regclass, 'circles_admin.watchlist_terms'::regclass,
        'circles_admin.announcements'::regclass, 'circles_admin.operator_preferences'::regclass)
      AND NOT EXISTS (
        SELECT 1 FROM pg_index i
        WHERE i.indrelid = c.conrelid AND i.indkey[0] = c.conkey[1]
      )
  ) THEN RAISE EXCEPTION 'FAIL a workflow foreign key has no covering index'; END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
    WHERE n.nspname='circles_admin'
      AND p.proname IN ('workflow_operator_has_role','reject_workflow_mutation','read_active_announcements','read_post_appeal_status')
      AND p.proconfig IS NULL
  ) THEN RAISE EXCEPTION 'FAIL a workflow function has a mutable search_path'; END IF;
END $$;

\echo WORKFLOW-REHEARSAL-ASSERTIONS-PASSED
