#!/usr/bin/env python3
# Author: Grok
"""G09 finite owned PG17.11 drill. No DSN, credential or remote inputs."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import select
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('source_rehearsal', ROOT/'scripts/rehearse-source-b22afaf8.py')
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)
OP = '00000000-0000-4000-8000-000000000001'
AUTH = '00000000-0000-4000-8000-000000000101'
PROVIDER = '00000000-0000-4000-8000-000000000201'
FP = 'a'*64
DIGEST = 'b'*64


def literal(value):
    return 'NULL' if value is None else "'"+str(value).replace("'", "''")+"'"


class Drill(source.Rehearsal):
    def __init__(self, output, inject_failure=None):
        super().__init__(output)
        self.inject_failure = inject_failure
        self.checks = []
        self.children = []

    def q(self, label, query, expected=None, user='postgres'):
        # The security installer intentionally revokes postgres -> runtime SET.
        # Fixture bootstrap may SET the role; the SQL then executes as that role.
        if query.startswith('SET ROLE ') and user == 'postgres':
            user = 'fixture_superuser'
        return self.sql('g09', label, query=query, expected=expected, user=user)

    def check(self, label, expression):
        value = self.q(label, f'SELECT ({expression})::text LIMIT 1;')
        if value != 'true':
            raise RuntimeError(f'Assertion failed: {label} (see bounded log)')
        self.checks.append(label)

    def call(self, label, action='suspend', target=2, request=1, digest=DIGEST, note='safety review', expected=None, **context):
        values = [context.get('operator', OP), context.get('open_id', 'g09-actor'), context.get('fingerprint', FP),
                  context.get('app_id', 'g09-app'), f'00000000-0000-4000-8000-{request:012d}' if request is not None else None,
                  digest, note, target]
        args = ','.join(literal(v) for v in values)
        self.q(label, f'SET ROLE circles_admin_runtime; SELECT circles_admin.native_user_{action}({args});', expected)
        self.checks.append(label)

    def mutation_refusal(self, label, mutation, expected, **call):
        self.q(label+'-setup', 'BEGIN; '+mutation+'; COMMIT;')
        self.call(label, request=100+len(self.checks), expected=expected, **call)

    def race(self, label, mutation, expected, **call):
        socket = str(self.clusters['g09']['path'])
        args = [str(source.BIN/'psql'),'-X','-w','-h',socket,'-p','55561','-U','postgres','-d','postgres',
                '-v','ON_ERROR_STOP=1','-c', f'BEGIN; {mutation}; SELECT pg_sleep(0.8); COMMIT;']
        child = subprocess.Popen(args, env=self.env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.children.append(child)
        # Observe the actual holder executing pg_sleep after its mutation/row lock.
        deadline = time.monotonic()+5
        while time.monotonic()<deadline:
            if self.q(label+'-holder', "SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND query LIKE 'BEGIN;%pg_sleep(0.8)%' AND wait_event='PgSleep')::text LIMIT 1;")=='true':
                break
            time.sleep(.03)
        else:
            raise RuntimeError('Owned race holder did not acquire its row lock')
        self.call(label, request=500+len(self.checks), expected=expected, **call)
        output = child.communicate(timeout=10)[0]
        self.log.write(output.decode()); self.log.flush()
        if child.returncode:
            raise RuntimeError('Owned race holder failed')

    def execute_drill(self):
        output = self.output
        if output.exists() or ROOT in output.parents or output in ROOT.parents:
            raise ValueError('Evidence output must be NEW and outside the repository')
        output.mkdir(parents=True,mode=0o700)
        self.log = (output/'rehearsal.log').open('w')
        result = {'id':'G09','success':False,'proof':'actual PG17.11 SQL; synthetic provider rows; no HTTP/native/provider operations', 'checks':self.checks,'steps':self.steps}
        error = None
        try:
            fixture = (ROOT/'fixtures/circles-source-b22afaf8-schema.sql').read_bytes()
            if source.digest(fixture)!='ef1d2d921e11b628f84183e708f778ab16cb6aa1124769e291f51092a1357b55':
                raise ValueError('Frozen generated fixture changed')
            self.start('g09')
            if self.inject_failure=='after-start':
                raise RuntimeError('Injected G09 failure after owned start')
            # Interpose unchanged 004 before unchanged source0018 FORCE RLS. 004
            # deliberately expects the old users FORCE=false; never alter its bytes
            # or weaken the final cohort to force it onto the completed fixture.
            anchor = b'\n-- BEGIN UNMODIFIED b22 SOURCE operations/migrations/0018_force_rls_and_receipt_key.sql '
            if fixture.count(anchor)!=1:
                raise ValueError('Source prerequisite order anchor drift')
            before, after = fixture.split(anchor)
            pre = output/'source-before-0018.sql'; pre.write_bytes(before)
            post = output/'source-from-0018.sql'; post.write_bytes(source.APPROVAL.encode()+anchor+after)
            self.sql('g09','source-before-force',file=pre)
            self.sql('g09','unchanged-app-binding004',file=ROOT/'integration/prepared-security-20261027/004_native_application_binding.sql')
            self.sql('g09','unchanged-handoff0004',file=ROOT/'drizzle/migrations/0004_admin_review_handoffs.sql')
            self.sql('g09','unchanged-source-identity0012',file=ROOT/'drizzle/migrations/0012_admin_source_identity_boundary.sql')
            self.sql('g09','remaining-unchanged-source',file=post)
            self.check('final-source-force-rls', "(SELECT count(*)=49 AND bool_and(relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' AND c.relkind='r')")
            baseline = json.loads(self.q('baseline-catalog',source.capture_sql()))
            old_helpers = self.q('old-helpers', "SELECT jsonb_agg(jsonb_build_object('oid',p.oid,'name',p.proname,'owner',p.proowner,'body',p.prosrc,'acl',p.proacl,'config',p.proconfig) ORDER BY p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' LIMIT 1;")
            for label, mutation, restore, refusal in [
                ('login-role-drift','ALTER ROLE circles_admin_native_executor LOGIN','ALTER ROLE circles_admin_native_executor NOLOGIN','sealed executor posture'),
                ('source-force-drift','ALTER TABLE circles_app."accountSuspensions" NO FORCE ROW LEVEL SECURITY','ALTER TABLE circles_app."accountSuspensions" FORCE ROW LEVEL SECURITY','FORCE RLS dependency'),
                ('helper-public-acl-drift','GRANT EXECUTE ON FUNCTION circles_admin.native_require_actor(uuid,text,text,text) TO PUBLIC','REVOKE EXECUTE ON FUNCTION circles_admin.native_require_actor(uuid,text,text,text) FROM PUBLIC','sealed actor/audit prerequisite drift'),
            ]:
                self.q(label+'-setup',mutation,user='fixture_superuser')
                self.sql('g09',label+'-installer-refused',file=ROOT/'integration/prepared-cross-app-20261205/002_native_account_safety.sql',expected=refusal)
                self.q(label+'-restore',restore,user='fixture_superuser')
                self.checks.append(label+'-installer-refused')
            if json.loads(self.q('preflight-refusal-catalog-rollback',source.capture_sql()))!=baseline:
                raise RuntimeError('Preflight refusal altered source catalog')
            self.checks.append('preflight-refusal-catalog-rollback')
            self.sql('g09','G09-additive-installer',file=ROOT/'integration/prepared-cross-app-20261205/002_native_account_safety.sql')
            self.sql('g09','G09-reapplication-refused',file=ROOT/'integration/prepared-cross-app-20261205/002_native_account_safety.sql',expected='fresh additive installation required')
            self.check('installer-owner-posture-cleanup', "NOT has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') AND NOT pg_has_role('postgres','circles_admin_native_executor','SET') AND NOT pg_has_role('circles_admin_runtime','circles_admin_native_executor','MEMBER') AND NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='circles_admin_native_executor' AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls))")
            after_helpers = self.q('old-helpers-preserved', "SELECT jsonb_agg(jsonb_build_object('oid',p.oid,'name',p.proname,'owner',p.proowner,'body',p.prosrc,'acl',CASE WHEN p.proname='native_append_audit' THEN p.proacl ELSE p.proacl END,'config',p.proconfig) ORDER BY p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname NOT IN ('native_user_suspend','native_user_unsuspend','native_user_suspended') LIMIT 1;")
            if after_helpers!=old_helpers:
                raise RuntimeError('Existing helper OID/body/ACL changed')
            self.checks.append('old-helper-OID-body-ACL-preserved-including-replay')
            self.q('synthetic-source-rows', '''INSERT INTO circles_app.users(id,"openId",name,role) VALUES (1,'g09-actor','Synthetic Admin','admin'),(2,'g09-target','Synthetic Target','user'),(3,'g09-protected','Protected Admin','admin'),(4,'g09-auditrollback','Rollback Target','user'),(5,'g09-deleted','Deleted Target','user');
INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES ('%s','Synthetic Admin','g09@example.invalid','g09-actor','admin');
INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,expires_at,auth_provider) VALUES ('%s','%s','g09-app',now()+interval '30 minutes','supabase');
INSERT INTO circles_app.streams(id,"hostId",title,status) VALUES (100,2,'Synthetic live','live'),(101,2,'Synthetic ended','ended'),(104,4,'Rollback live','live');
INSERT INTO circles_app."activeHostLeases"("hostId","streamId","lastHeartbeatAt") VALUES (4,104,now());
INSERT INTO circles_app."liveSignals"("streamId","fromId",kind,payload) VALUES (100,2,'join','synthetic'),(104,4,'join','synthetic');
INSERT INTO circles_app."safetyReports"("reporterId","targetType","targetId","subjectUserId",reason,status) VALUES (3,'user',2,2,'matching open','open'),(4,'user',2,2,'already closed','dismissed'),(3,'post',100,2,'not user target','open'),(2,'user',4,4,'rollback open','open');
''' % (OP,FP,OP))
            self.q('synthetic-provider-rows',f"INSERT INTO auth.users(id) VALUES ('{AUTH}'); INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES ('{PROVIDER}','{AUTH}','aal2',now()+interval '1 hour');",user='supabase_admin')
            self.q('synthetic-provider-binding',f"INSERT INTO circles_admin.auth_subjects(auth_user_id,operator_id) VALUES ('{AUTH}','{OP}'); INSERT INTO circles_admin.supabase_sessions(fingerprint,auth_user_id,provider_session_id,token_expires_at) VALUES ('{FP}','{AUTH}','{PROVIDER}',now()+interval '1 hour');")
            if self.inject_failure=='after-install':
                raise RuntimeError('Injected G09 failure after install')
            self.call('first-suspend')
            self.check('source-suspension-live-signals-reports-audits-atomic', '''EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=2 AND reason='safety review' AND "suspendedBy"=1)
AND EXISTS(SELECT 1 FROM circles_app.streams WHERE id=100 AND status='ended' AND "endedAt" IS NOT NULL)
AND EXISTS(SELECT 1 FROM circles_app.streams WHERE id=101 AND status='ended' AND "endedAt" IS NULL)
AND NOT EXISTS(SELECT 1 FROM circles_app."liveSignals" WHERE "streamId"=100)
AND EXISTS(SELECT 1 FROM circles_app."activeHostLeases" WHERE "hostId"=2 AND "streamId" IS NULL AND "lastHeartbeatAt" IS NULL)
AND EXISTS(SELECT 1 FROM circles_app."safetyReports" WHERE "targetType"='user' AND "targetId"=2 AND status='actioned' AND "reviewedBy"=1 AND "resolutionNote"='safety review')
AND EXISTS(SELECT 1 FROM circles_app."safetyReports" WHERE "targetType"='user' AND "targetId"=2 AND status='dismissed' AND "reviewedBy" IS NULL)
AND EXISTS(SELECT 1 FROM circles_app."safetyReports" WHERE "targetType"='post' AND status='open')
AND (SELECT count(*)=1 FROM circles_app."safetyAdminActions" WHERE action='suspend' AND "targetId"=2)
AND (SELECT count(*)=1 FROM circles_admin.audit WHERE action='user.suspend' AND target_id='2' AND request_digest='%s')''' % DIGEST)
            self.call('same-receipt-no-duplicate')
            self.check('replay-audit-count-one', '(SELECT count(*)=1 FROM circles_app."safetyAdminActions" WHERE "targetId"=2) AND (SELECT count(*)=1 FROM circles_admin.audit)')
            self.call('request-digest-collision',digest='c'*64,expected='NATIVE_CONFLICT')
            self.call('request-target-collision',target=4,expected='NATIVE_CONFLICT')
            self.call('request-note-collision',note='different note',expected='NATIVE_CONFLICT')
            self.call('self-refusal',target=1,request=2,expected='NATIVE_FORBIDDEN')
            self.call('protected-source-admin',target=3,request=3,expected='NATIVE_FORBIDDEN')
            self.call('missing-target',target=999,request=4,expected='NATIVE_NOT_FOUND')
            self.call('unsuspend',action='unsuspend',request=5)
            self.call('old-suspend-receipt-must-not-resuspend')
            self.check('receipt-after-later-reinstatement', 'NOT EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=2) AND (SELECT count(*)=2 FROM circles_app."safetyAdminActions" WHERE "targetId"=2) AND (SELECT status=\'ended\' FROM circles_app.streams WHERE id=100)')
            self.call('new-suspend-existing-state',request=6)
            self.call('old-unsuspend-receipt-must-not-lift-new-suspension',action='unsuspend',request=5)
            self.check('unsuspend-replay-retains-later-suspension', 'EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=2) AND (SELECT count(*)=3 FROM circles_app."safetyAdminActions" WHERE "targetId"=2)')
            for label, args in [('null-note',{'note':None}),('short-note',{'note':'    x   '}),('long-note',{'note':'x'*501}),('null-digest',{'digest':None}),('null-request',{'request':None}),('negative-target',{'target':-1})]:
                self.call(label,request=50+len(self.checks),expected='NATIVE_BAD_REQUEST',**{k:v for k,v in args.items() if k!='request'}) if 'request' not in args else self.call(label,expected='NATIVE_BAD_REQUEST',**args)
            self.call('astral-500-code-points',target=4,request=60,note='\ufeff'+('🧪'*500)+'\u00a0')
            self.check('astral-source-note-exact', '(SELECT char_length(reason)=500 FROM circles_app."accountSuspensions" WHERE "userId"=4)')
            self.q('reset-rollback-target', 'DELETE FROM circles_app."accountSuspensions" WHERE "userId"=4; UPDATE circles_app.streams SET status=\'live\',"endedAt"=NULL WHERE id=104; INSERT INTO circles_app."liveSignals"("streamId","fromId",kind,payload) VALUES (104,4,\'join\',\'synthetic rollback\'); UPDATE circles_app."activeHostLeases" SET "streamId"=104,"lastHeartbeatAt"=now() WHERE "hostId"=4; UPDATE circles_app."safetyReports" SET status=\'open\',"reviewedBy"=NULL,"reviewedAt"=NULL,"resolutionNote"=NULL WHERE "targetId"=4;')
            self.q('audit-failure-trigger', "CREATE FUNCTION circles_admin.g09_test_audit_failure() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN IF NEW.target_id='4' THEN RAISE EXCEPTION 'G09_SYNTHETIC_AUDIT_FAILURE'; END IF; RETURN NEW; END $$; CREATE TRIGGER g09_test_failure BEFORE INSERT ON circles_admin.audit FOR EACH ROW EXECUTE FUNCTION circles_admin.g09_test_audit_failure();")
            self.call('audit-failure-rolls-back-suspend',target=4,request=61,expected='G09_SYNTHETIC_AUDIT_FAILURE')
            self.check('all-source-effects-rolled-back', 'NOT EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=4) AND (SELECT status=\'live\' AND "endedAt" IS NULL FROM circles_app.streams WHERE id=104) AND EXISTS(SELECT 1 FROM circles_app."liveSignals" WHERE "streamId"=104) AND (SELECT "streamId"=104 FROM circles_app."activeHostLeases" WHERE "hostId"=4) AND EXISTS(SELECT 1 FROM circles_app."safetyReports" WHERE "targetId"=4 AND status=\'open\' AND "reviewedBy" IS NULL) AND (SELECT count(*)=1 FROM circles_app."safetyAdminActions" WHERE "targetId"=4) AND NOT EXISTS(SELECT 1 FROM circles_admin.audit WHERE request_id=\'00000000-0000-4000-8000-000000000061\')')
            self.q('unsuspend-rollback-fixture','INSERT INTO circles_app."accountSuspensions"("userId",reason,"suspendedBy") VALUES (4,\'rollback fixture\',1);')
            self.call('audit-failure-rolls-back-unsuspend',action='unsuspend',target=4,request=62,expected='G09_SYNTHETIC_AUDIT_FAILURE')
            self.check('unsuspend-and-source-audit-rolled-back','EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=4 AND reason=\'rollback fixture\') AND (SELECT count(*)=1 FROM circles_app."safetyAdminActions" WHERE "targetId"=4) AND NOT EXISTS(SELECT 1 FROM circles_admin.audit WHERE request_id=\'00000000-0000-4000-8000-000000000062\')')
            self.q('unsuspend-rollback-fixture-remove','DELETE FROM circles_app."accountSuspensions" WHERE "userId"=4')
            self.q('drop-synthetic-audit-trigger','DROP TRIGGER g09_test_failure ON circles_admin.audit; DROP FUNCTION circles_admin.g09_test_audit_failure();')
            for label, mutation, restore in [
                ('source-role-lost',"UPDATE circles_app.users SET role='user' WHERE id=1", "UPDATE circles_app.users SET role='admin' WHERE id=1"),
                ('console-role-lost',f"UPDATE circles_admin.operators SET role='moderator' WHERE id='{OP}'", f"UPDATE circles_admin.operators SET role='admin' WHERE id='{OP}'"),
                ('session-revoked',f"UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint='{FP}'",f"UPDATE circles_admin.sessions SET revoked_at=NULL WHERE fingerprint='{FP}'"),
                ('session-expired',f"UPDATE circles_admin.sessions SET expires_at=now()-interval '1 minute',created_at=now()-interval '2 minutes' WHERE fingerprint='{FP}'",f"UPDATE circles_admin.sessions SET expires_at=now()+interval '30 minutes' WHERE fingerprint='{FP}'"),
                ('operator-revoked',f"UPDATE circles_admin.operators SET status='revoked' WHERE id='{OP}'", f"UPDATE circles_admin.operators SET status='active' WHERE id='{OP}'"),
                ('binding-expired',f"UPDATE circles_admin.supabase_sessions SET token_expires_at=now()-interval '1 second' WHERE fingerprint='{FP}'",f"UPDATE circles_admin.supabase_sessions SET token_expires_at=now()+interval '1 hour' WHERE fingerprint='{FP}'"),
                ('mapping-revoked',f"UPDATE circles_admin.auth_subjects SET status='revoked' WHERE operator_id='{OP}'",f"UPDATE circles_admin.auth_subjects SET status='active' WHERE operator_id='{OP}'"),
            ]:
                self.mutation_refusal(label,mutation,'NATIVE_FORBIDDEN')
                self.call(label+'-replay',expected='NATIVE_FORBIDDEN')
                self.q(label+'-restore',restore)
            for label, mutation, restore in [
                ('provider-user-banned',f"UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='{AUTH}'",f"UPDATE auth.users SET banned_until=NULL WHERE id='{AUTH}'"),
                ('provider-user-deleted',f"UPDATE auth.users SET deleted_at=now() WHERE id='{AUTH}'",f"UPDATE auth.users SET deleted_at=NULL WHERE id='{AUTH}'"),
                ('provider-aal-lost',f"UPDATE auth.sessions SET aal='aal1' WHERE id='{PROVIDER}'",f"UPDATE auth.sessions SET aal='aal2' WHERE id='{PROVIDER}'"),
                ('provider-session-expired',f"UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id='{PROVIDER}'",f"UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id='{PROVIDER}'"),
            ]:
                self.q(label+'-setup',mutation,user='supabase_admin')
                self.call(label,request=200+len(self.checks),expected='NATIVE_FORBIDDEN')
                self.call(label+'-replay',expected='NATIVE_FORBIDDEN')
                self.q(label+'-restore',restore,user='supabase_admin')
            for label, ctx in [('wrong-app',{'app_id':'wrong'}),('wrong-openid',{'open_id':'wrong'}),('wrong-fingerprint',{'fingerprint':'d'*64}),('wrong-operator',{'operator':'00000000-0000-4000-8000-000000000999'})]:
                self.call(label,expected='NATIVE_FORBIDDEN',**ctx)
            self.race('locked-target-promotion', "UPDATE circles_app.users SET role='admin' WHERE id=4",'NATIVE_FORBIDDEN',target=4)
            self.q('restore-target-role',"UPDATE circles_app.users SET role='user' WHERE id=4")
            self.race('locked-actor-demotion', "UPDATE circles_app.users SET role='user' WHERE id=1",'NATIVE_FORBIDDEN')
            self.q('restore-actor-role',"UPDATE circles_app.users SET role='admin' WHERE id=1")
            self.race('locked-target-deletion', 'DELETE FROM circles_app.users WHERE id=5','NATIVE_NOT_FOUND',target=5)
            # An in-flight host holds its lease then inserts a stream (FK KEY SHARE).
            # Target NO KEY UPDATE permits completion instead of user/lease deadlock;
            # the suspension discovers and ends that new live row AFTER lease wait.
            self.q('lease-race-source-user','INSERT INTO circles_app.users(id,"openId",name) VALUES (6,\'g09-lease-race\',\'Synthetic Host\'); INSERT INTO circles_app."activeHostLeases"("hostId") VALUES (6);')
            self.race('host-lease-stream-FK-race', 'UPDATE circles_app."activeHostLeases" SET "lastHeartbeatAt"=now() WHERE "hostId"=6; SELECT pg_sleep(0.8); INSERT INTO circles_app.streams(id,"hostId",title) VALUES (106,6,\'In-flight fixture\')',None,target=6)
            self.check('lease-race-live-set-discovered-after-lock','EXISTS(SELECT 1 FROM circles_app.streams WHERE id=106 AND status=\'ended\' AND "endedAt" IS NOT NULL) AND EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=6)')
            self.q('foreign-lease-fixture','INSERT INTO circles_app."activeHostLeases"("hostId","streamId") VALUES (3,104)')
            self.call('foreign-host-lease-refused',target=4,request=90,expected='NATIVE_CONFLICT foreign host lease reference')
            self.check('foreign-host-lease-refusal-rollback','NOT EXISTS(SELECT 1 FROM circles_app."accountSuspensions" WHERE "userId"=4) AND (SELECT status=\'live\' FROM circles_app.streams WHERE id=104)')
            self.q('foreign-lease-fixture-remove','DELETE FROM circles_app."activeHostLeases" WHERE "hostId"=3')
            for role in ['anon','authenticated','service_role','circles_app_runtime']:
                self.q('sealed-call-denied-'+role, "SET ROLE "+role+"; SELECT circles_admin.native_user_suspended(2);", expected='permission denied')
                self.checks.append('sealed-call-denied-'+role)
            for statement in ['INSERT INTO circles_app."accountSuspensions"("userId",reason) VALUES (3,\'bad\')', 'UPDATE circles_app."safetyReports" SET status=\'dismissed\'', 'DELETE FROM circles_app."accountSuspensions"', 'UPDATE circles_app."safetyAdminActions" SET note=\'bad\'', 'SELECT reason FROM circles_app."accountSuspensions"']:
                self.q('no-runtime-direct-source-DML', 'SET ROLE circles_admin_runtime; '+statement,expected='permission denied')
                self.checks.append('no-runtime-direct-source-DML')
            self.check('no-executor-audit-rewrite-or-provider-data', "NOT has_table_privilege('circles_admin_native_executor','circles_app.\"safetyAdminActions\"','UPDATE,DELETE,TRUNCATE') AND NOT has_table_privilege('circles_admin_native_executor','circles_admin.audit','UPDATE,DELETE,TRUNCATE') AND NOT has_column_privilege('circles_admin_native_executor','auth.users','id','SELECT')")
            if self.q('directory-state-runtime','SET ROLE circles_admin_runtime; SELECT circles_admin.native_user_suspended(2)::text||\'|\'||circles_admin.native_user_suspended(999)::text;') != 'true|false':
                raise RuntimeError('Narrow directory predicate state differs')
            self.checks.append('narrow-directory-state-true-false')
            (output/'catalog.json').write_text(json.dumps(json.loads(self.q('final-catalog',source.capture_sql())),indent=2)+'\n')
            (output/'authority.json').write_text(json.dumps(json.loads(self.q('final-authority',source.EXTENDED_SQL)),indent=2)+'\n')
            # Actual app consumer SQL through a mocked database-acquisition seam,
            # using this same owned source cluster, never a DSN or production env.
            app_env = {**self.env,'PATH':'/home/ubuntu/.nvm/versions/node/v22.23.4/bin:/usr/bin:/bin',
                       'HOME':'/home/ubuntu','CIRCLES_G09_TEST_SOCKET':str(self.clusters['g09']['path'])}
            self.env, saved = app_env, self.env
            try:
                self.run('app-focused-real-service-SQL', ['/home/ubuntu/.nvm/versions/node/v22.23.4/bin/node',
                  '/home/ubuntu/Circles/node_modules/vitest/vitest.mjs','run','--root','/home/ubuntu/Circles',
                  'tests/g09-account-safety.test.ts'],timeout=120)
            finally:
                self.env=saved
            result['success']=True
        except Exception as caught:
            error=str(caught); result['error']=error
        finally:
            for child in self.children:
                if child.poll() is None:
                    child.kill(); child.wait(timeout=10)
                if child.stdout and not child.stdout.closed:
                    child.stdout.close()
            cleanup, errors = self.cleanup()
            result['cleanup']=cleanup; result['cleanupErrors']=errors
            if errors:
                result['success']=False
            (output/'results.json').write_text(json.dumps(result,indent=2)+'\n')
            self.log.close()
        if error or result['cleanupErrors']:
            raise RuntimeError(error or '; '.join(result['cleanupErrors']))
        print(f'PASS {len(self.checks)} actual SQL checks; owned PG stopped and removed',flush=True)
        return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',required=True)
    parser.add_argument('--inject-failure',choices=['after-start','after-install'])
    args=parser.parse_args()
    try:
        Drill(args.output,args.inject_failure).execute_drill()
    except Exception as error:
        print('FAIL '+str(error),flush=True)
        return 1
    return 0


if __name__=='__main__':
    raise SystemExit(main())
