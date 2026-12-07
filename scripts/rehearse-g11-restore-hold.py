#!/usr/bin/env python3
# Author: Grok
"""G11 finite owned PG17.11 SQL/service drill; no DSN, remote or secret input."""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import signal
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
INSTALLER = ROOT/'integration/prepared-cross-app-20261205/004_native_restore_replay.sql'


def literal(value):
    return 'NULL' if value is None else "'"+str(value).replace("'", "''")+"'"


class Drill(source.Rehearsal):
    def __init__(self, output, inject_failure=None, historical_hold=False):
        super().__init__(output)
        self.inject_failure = inject_failure
        self.historical_hold = historical_hold
        self.checks = []
        self.children = []

    def q(self, label, query, expected=None, user='postgres'):
        if query.startswith('SET ROLE ') and user == 'postgres':
            user = 'fixture_superuser'
        return self.sql('g11', label, query=query, expected=expected, user=user)

    def install(self, label, path=INSTALLER, expected=None):
        file = self.output/(label+'.sql')
        file.write_bytes(source.APPROVAL.encode()+path.read_bytes())
        return self.sql('g11',label,file=file,expected=expected)

    def check(self, label, expression):
        if self.q(label, f'SELECT ({expression})::text LIMIT 1;') != 'true':
            raise RuntimeError(f'Assertion failed: {label} (see bounded log)')
        self.checks.append(label)

    def call_sql(self, target=100, request=1, digest=DIGEST, note='safety review', **context):
        values = [context.get('operator',OP),context.get('open_id','g11-actor'),context.get('fingerprint',FP),
                  context.get('app_id','g11-app'),f'00000000-0000-4000-8000-{request:012d}' if request is not None else None,
                  digest,note,target]
        return 'SET ROLE circles_admin_runtime; SELECT circles_admin.native_post_restore('+','.join(literal(v) for v in values)+');'

    def call(self, label, expected=None, **params):
        self.q(label,self.call_sql(**params),expected)
        self.checks.append(label)

    def spawn(self, label, query, user='postgres'):
        output = (self.output/(label+'.log')).open('wb')
        args = [str(source.BIN/'psql'),'-X','-w','-q','-h',str(self.clusters['g11']['path']),'-p','55561',
                '-U',user,'-d','postgres','-v','ON_ERROR_STOP=1','-c',f"SET application_name='{label}'; "+query]
        child = subprocess.Popen(args,env=self.env,stdout=output,stderr=subprocess.STDOUT,start_new_session=True)
        record = (child,output,self.output/(label+'.log'))
        self.children.append(record)
        return record

    def wait_activity(self, label, condition):
        deadline = min(self.deadline,time.monotonic()+5)
        while time.monotonic()<deadline:
            if self.q(label+'-observed',f"SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE application_name='{label}' AND {condition})::text LIMIT 1;",user='fixture_superuser')=='true':
                return
            time.sleep(.03)
        raise RuntimeError('Owned race did not reach expected database wait: '+label)

    def finish_child(self, record, expected=None):
        child,output,path = record
        child.wait(timeout=10)
        output.close()
        if path.stat().st_size>100000:
            raise RuntimeError('Owned race output exceeded bound')
        text=path.read_text()
        if expected:
            if child.returncode==0 or expected not in text:
                raise RuntimeError('Owned race refusal not observed')
        elif child.returncode:
            raise RuntimeError('Owned race failed; see bounded log')

    def race(self, label, mutation, expected=None, user='postgres', **params):
        holder=self.spawn(label, 'BEGIN; '+mutation+'; SELECT pg_sleep(0.8); COMMIT;',user)
        self.wait_activity(label,"wait_event='PgSleep'")
        self.call(label+'-call',expected=expected,request=500+len(self.checks),**params)
        self.finish_child(holder)

    def lock_order(self, label, held_table, later_table):
        holder=self.spawn(label+'-holder',f'BEGIN; SELECT 1 FROM {held_table} FOR UPDATE; SELECT pg_sleep(1.3); COMMIT;')
        self.wait_activity(label+'-holder',"wait_event='PgSleep'")
        pending=self.spawn(label+'-call',self.call_sql(target=102,request=700+len(self.checks)),user='fixture_superuser')
        self.wait_activity(label+'-call',"wait_event_type='Lock'")
        # The later lifecycle row must still be available while native waits on
        # the earlier row. NOWAIT is actual SQL, not source-string ordering proof.
        self.q(label+'-later-unlocked',f'BEGIN; SELECT 1 FROM {later_table} FOR UPDATE NOWAIT; ROLLBACK;')
        self.finish_child(holder); self.finish_child(pending)
        self.checks.append(label+'-actual-lock-order')

    def replay(self,label,action='post.restore',target=100,circle=None,expected=None,**context):
        args=[context.get('operator',OP),context.get('open_id','g11-actor'),context.get('fingerprint',FP),context.get('app_id','g11-app'),action,target,circle]
        self.q(label,'SET ROLE circles_admin_runtime; SELECT circles_admin.native_assert_replay('+','.join(literal(v) for v in args)+');',expected)
        self.checks.append(label)

    def execute_drill(self):
        if self.output.exists() or ROOT in self.output.parents or self.output in ROOT.parents:
            raise ValueError('Evidence output must be NEW and outside the repository')
        if os.geteuid()==0:
            raise ValueError('Unprivileged OS user required')
        for program in ('postgres','initdb','pg_ctl','psql'):
            version=subprocess.run([str(source.BIN/program),'--version'],env=self.env,capture_output=True,check=True,timeout=10).stdout.decode().strip()
            if version!=f'{program} (PostgreSQL) 17.11':
                raise ValueError('Only supplied PostgreSQL17.11 binaries allowed')
        self.output.mkdir(parents=True,mode=0o700)
        self.log=(self.output/'rehearsal.log').open('w')
        result={'id':'G11','success':False,'historicalHold':self.historical_hold,'proof':'actual PG17.11 SQL/source consumers; synthetic provider rows; not HTTP/native/MFA', 'checks':self.checks,'steps':self.steps}
        error=None
        try:
            fixture=(ROOT/'fixtures/circles-source-b22afaf8-schema.sql').read_bytes()
            if source.digest(fixture)!='ef1d2d921e11b628f84183e708f778ab16cb6aa1124769e291f51092a1357b55':
                raise ValueError('Frozen generated fixture changed')
            self.start('g11')
            if self.inject_failure=='after-start': raise RuntimeError('Injected G11 failure after owned start')
            anchor=b'\n-- BEGIN UNMODIFIED b22 SOURCE operations/migrations/0018_force_rls_and_receipt_key.sql '
            before,after=fixture.split(anchor)
            pre=self.output/'source-before-0018.sql';pre.write_bytes(before)
            post=self.output/'source-from-0018.sql';post.write_bytes(source.APPROVAL.encode()+anchor+after)
            self.sql('g11','source-before-force',file=pre)
            self.install('unchanged-app-binding004',ROOT/'integration/prepared-security-20261027/004_native_application_binding.sql')
            self.install('unchanged-handoff0004',ROOT/'drizzle/migrations/0004_admin_review_handoffs.sql')
            self.install('unchanged-source-identity0012',ROOT/'drizzle/migrations/0012_admin_source_identity_boundary.sql')
            self.sql('g11','remaining-unchanged-source',file=post)
            if self.historical_hold:
                self.install('unchanged-optional-hold001',ROOT/'integration/prepared-removal-hold-20261203/001_native_removal_hold.sql')
            self.install('G09-prerequisite',ROOT/'integration/prepared-cross-app-20261205/002_native_account_safety.sql')
            self.install('G10-prerequisite',ROOT/'integration/prepared-cross-app-20261205/003_native_post_takedown.sql')
            self.check('all49-FORCE-RLS','(SELECT count(*)=49 AND bool_and(relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=\'circles_app\' AND c.relkind=\'r\')')
            replay_oid=self.q('predecessor-replay-oid',"SELECT oid FROM pg_proc WHERE oid='circles_admin.native_assert_replay(uuid,text,text,text,text,integer,integer)'::regprocedure LIMIT 1;")
            old_helpers=self.q('old-helpers',"SELECT jsonb_agg(jsonb_build_object('oid',p.oid,'name',p.proname,'owner',p.proowner,'body',p.prosrc,'acl',p.proacl,'config',p.proconfig) ORDER BY p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname NOT IN ('native_assert_replay','native_post_restore','native_post_removal_hold') LIMIT 1;")
            for label,mutation,restore,expected in [
                ('default-drift','ALTER TABLE circles_app."contentTakedowns" ALTER COLUMN "purgeAfter" DROP DEFAULT','ALTER TABLE circles_app."contentTakedowns" ALTER COLUMN "purgeAfter" SET DEFAULT (now()+interval \'90 days\')','exact fresh source hold'),
                ('grant-drift','REVOKE UPDATE ON circles_app."contentTakedowns" FROM circles_app_runtime','GRANT UPDATE ON circles_app."contentTakedowns" TO circles_app_runtime','exact fresh source hold'),
                ('executor-login','ALTER ROLE circles_admin_native_executor LOGIN','ALTER ROLE circles_admin_native_executor NOLOGIN','sealed executor posture'),
                ('replay-acl','GRANT EXECUTE ON FUNCTION circles_admin.native_assert_replay(uuid,text,text,text,text,integer,integer) TO PUBLIC','REVOKE EXECUTE ON FUNCTION circles_admin.native_assert_replay(uuid,text,text,text,text,integer,integer) FROM PUBLIC','prerequisite drift'),
            ]:
                self.q(label+'-setup',mutation,user='fixture_superuser')
                before=self.q(label+'-catalog-before',source.capture_sql())
                self.install(label+'-refused',expected=expected)
                if self.q(label+'-catalog-after',source.capture_sql())!=before: raise RuntimeError('Failed installer changed catalog')
                self.q(label+'-restore',restore,user='fixture_superuser');self.checks.append(label+'-actual-installer-rollback')
            self.install('G11-additive-installer')
            self.install('G11-reapplication-refused',expected='fresh additive installation required')
            self.checks.append('additive-reapplication-refused')
            if self.q('successor-replay-oid',"SELECT oid FROM pg_proc WHERE oid='circles_admin.native_assert_replay(uuid,text,text,text,text,integer,integer)'::regprocedure LIMIT 1;")!=replay_oid: raise RuntimeError('Replay OID changed')
            after=self.q('other-helpers-preserved',"SELECT jsonb_agg(jsonb_build_object('oid',p.oid,'name',p.proname,'owner',p.proowner,'body',p.prosrc,'acl',p.proacl,'config',p.proconfig) ORDER BY p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname NOT IN ('native_assert_replay','native_post_restore','native_post_removal_hold') LIMIT 1;")
            if old_helpers!=after: raise RuntimeError('Unowned helpers changed')
            self.checks.append('replay-OID-and-unowned-helper-body-ACL-preserved')
            self.check('transient-ownership-cleaned',"NOT has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE') AND NOT pg_has_role('postgres','circles_admin_native_executor','SET') AND NOT pg_has_role('circles_admin_runtime','circles_admin_native_executor','MEMBER')")
            self.q('synthetic-source-rows',f'''INSERT INTO circles_app.users(id,"openId",name,role) VALUES (1,'g11-actor','Synthetic Admin','admin'),(2,'g11-author','Synthetic Author','user'),(3,'g11-reporter','Synthetic Reporter','user');
INSERT INTO circles_admin.operators(id,name,email,open_id,role) VALUES ('{OP}','Synthetic Admin','g11@example.invalid','g11-actor','admin');
INSERT INTO circles_admin.sessions(fingerprint,operator_id,app_id,expires_at,auth_provider) VALUES ('{FP}','{OP}','g11-app',now()+interval '30 minutes','supabase');
INSERT INTO circles_app.circles(id,name,description,category,"ownerId") VALUES (10,'Synthetic Circle','Synthetic fixture','synthetic',1);
INSERT INTO circles_app.memberships("circleId","userId",role) VALUES(10,1,'owner');
INSERT INTO circles_app.posts(id,"authorId","circleId",text) SELECT n,2,CASE WHEN n=102 THEN 10 ELSE NULL END,'synthetic retained' FROM generate_series(100,109) n;
INSERT INTO circles_app."moderationCases"(id,"circleId","postId","sourcePostId","subjectUserId",status,"reportCount") VALUES (20,10,102,102,2,'removed',1);
INSERT INTO circles_app."moderationActions"("caseId","reviewerId",decision,note) VALUES (20,3,'remove','original immutable decision');
INSERT INTO circles_app."moderationAppeals"(id,"caseId","authorId",reason) VALUES (30,20,2,'original appeal');
INSERT INTO circles_app."contentTakedowns"("targetType","targetId",reason,source,"takenDownBy","createdAt","purgeAfter") SELECT 'post',n,'original removal',CASE WHEN n=103 THEN 'author_deleted' ELSE 'admin' END,1,'2026-01-01Z','2026-04-01Z' FROM generate_series(100,109)n;
UPDATE circles_app."contentTakedowns" SET "purgedAt"='2026-05-01Z' WHERE "targetId"=104;
DELETE FROM circles_app.posts WHERE id=105;''')
            self.q('provider-synthetic-rows',f"INSERT INTO auth.users(id) VALUES ('{AUTH}'); INSERT INTO auth.sessions(id,user_id,aal,not_after) VALUES ('{PROVIDER}','{AUTH}','aal2',now()+interval '1 hour');",user='supabase_admin')
            self.q('synthetic-provider-binding',f"INSERT INTO circles_admin.auth_subjects(auth_user_id,operator_id) VALUES ('{AUTH}','{OP}'); INSERT INTO circles_admin.supabase_sessions(fingerprint,auth_user_id,provider_session_id,token_expires_at) VALUES ('{FP}','{AUTH}','{PROVIDER}',now()+interval '1 hour');")
            if self.inject_failure=='after-install': raise RuntimeError('Injected G11 failure after install')
            self.call('new-native-restore')
            self.check('atomic-restore-retained-post-and-two-audits',"NOT EXISTS(SELECT 1 FROM circles_app.\"contentTakedowns\" WHERE \"targetId\"=100) AND EXISTS(SELECT 1 FROM circles_app.posts WHERE id=100) AND (SELECT count(*)=1 FROM circles_app.\"safetyAdminActions\" WHERE \"targetId\"=100 AND action='restore') AND (SELECT count(*)=1 FROM circles_admin.audit WHERE target_id='100' AND action='post.restore')")
            self.call('matching-direct-receipt')
            self.replay('parent-replay-authority-acknowledgement')
            self.call('digest-collision',digest='c'*64,expected='NATIVE_CONFLICT')
            self.call('target-collision',target=101,expected='NATIVE_CONFLICT')
            self.call('note-collision',note='different review',expected='NATIVE_CONFLICT')
            self.q('late-independent-author-removal',"INSERT INTO circles_app.\"contentTakedowns\"(\"targetType\",\"targetId\",reason,source) VALUES('post',100,'later author deletion','author_deleted')")
            late=self.q('late-state-before',"SELECT row_to_json(t) FROM circles_app.\"contentTakedowns\" t WHERE \"targetId\"=100 LIMIT 1;")
            self.call('old-direct-receipt-no-late-restoration');self.replay('old-parent-receipt-no-late-restoration')
            if late!=self.q('late-state-after',"SELECT row_to_json(t) FROM circles_app.\"contentTakedowns\" t WHERE \"targetId\"=100 LIMIT 1;"):raise RuntimeError('Replay lifted later hold')
            self.checks.append('late-author-removal-byte-state-preserved')
            self.call('new-author-removal-refused',request=2,expected='NATIVE_FORBIDDEN')
            self.q('late-purge',"UPDATE circles_app.\"contentTakedowns\" SET \"purgedAt\"=now() WHERE \"targetId\"=100; DELETE FROM circles_app.posts WHERE id=100")
            self.call('old-receipt-after-purge');self.replay('parent-receipt-after-purge')
            self.call('new-purged-restore-refused',request=3,expected='NATIVE_CONFLICT')
            for label,params in [('author-deleted',{'target':103,'request':4}),('purged',{'target':104,'request':5}),('missing-held-post',{'target':105,'request':6}),('missing-hold',{'target':999,'request':7})]:
                self.call(label+'-new-refusal',expected='NATIVE_FORBIDDEN' if label=='author-deleted' else ('NATIVE_NOT_FOUND' if label=='missing-hold' else 'NATIVE_CONFLICT'),**params)
            for label,params in [('null-note',{'note':None}),('short-note',{'note':' x '}),('long-note',{'note':'x'*501}),('bad-digest',{'digest':'bad'}),('null-request',{'request':None}),('zero-target',{'target':0})]:self.call(label,expected='NATIVE_BAD_REQUEST',**params)
            self.call('astral-500-normalized',target=109,request=9,note='\ufeff'+('🧪'*500)+'\u00a0')
            for label,table,failure in [('admin-audit','circles_admin.audit','G11_ADMIN_AUDIT_FAILURE'),('source-audit','circles_app."safetyAdminActions"','G11_SOURCE_AUDIT_FAILURE')]:
                condition="NEW.target_id='101'" if label=='admin-audit' else 'NEW."targetId"=101'
                self.q(label+'-trigger',f"CREATE FUNCTION circles_admin.g11_test_failure() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$ BEGIN IF {condition} THEN RAISE EXCEPTION '{failure}'; END IF; RETURN NEW; END $$; CREATE TRIGGER g11_test_failure BEFORE INSERT ON {table} FOR EACH ROW EXECUTE FUNCTION circles_admin.g11_test_failure();")
                self.call(label+'-rollback',target=101,request=10+len(self.checks),expected=failure)
                self.check(label+'-all-effects-rolled-back',"EXISTS(SELECT 1 FROM circles_app.\"contentTakedowns\" WHERE \"targetId\"=101) AND NOT EXISTS(SELECT 1 FROM circles_app.\"safetyAdminActions\" WHERE \"targetId\"=101) AND NOT EXISTS(SELECT 1 FROM circles_admin.audit WHERE target_id='101')")
                self.q(label+'-drop',f'DROP TRIGGER g11_test_failure ON {table}; DROP FUNCTION circles_admin.g11_test_failure();')
            for label,mutation,restore in [
                ('source-role-loss',"UPDATE circles_app.users SET role='user' WHERE id=1","UPDATE circles_app.users SET role='admin' WHERE id=1"),
                ('console-role-loss',f"UPDATE circles_admin.operators SET role='moderator' WHERE id='{OP}'",f"UPDATE circles_admin.operators SET role='admin' WHERE id='{OP}'"),
                ('session-revoked',f"UPDATE circles_admin.sessions SET revoked_at=now() WHERE fingerprint='{FP}'",f"UPDATE circles_admin.sessions SET revoked_at=NULL WHERE fingerprint='{FP}'"),
                ('wrong-binding-app',f"UPDATE circles_admin.sessions SET app_id='other' WHERE fingerprint='{FP}'",f"UPDATE circles_admin.sessions SET app_id='g11-app' WHERE fingerprint='{FP}'"),
                ('provider-binding-expired',f"UPDATE circles_admin.supabase_sessions SET token_expires_at=now()-interval '1 second' WHERE fingerprint='{FP}'",f"UPDATE circles_admin.supabase_sessions SET token_expires_at=now()+interval '1 hour' WHERE fingerprint='{FP}'"),
                ('mapping-revoked',f"UPDATE circles_admin.auth_subjects SET status='revoked' WHERE operator_id='{OP}'",f"UPDATE circles_admin.auth_subjects SET status='active' WHERE operator_id='{OP}'"),
            ]:
                self.q(label+'-setup',mutation)
                self.call(label+'-new',target=101,request=200+len(self.checks),expected='NATIVE_FORBIDDEN')
                self.call(label+'-direct-receipt',expected='NATIVE_FORBIDDEN')
                for action in ('user.suspend','user.unsuspend','post.takedown','post.restore'): self.replay(label+'-'+action,action=action,expected='NATIVE_FORBIDDEN')
                self.q(label+'-restore',restore)
            for label,mutation,restore in [
                ('provider-banned',f"UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='{AUTH}'",f"UPDATE auth.users SET banned_until=NULL WHERE id='{AUTH}'"),
                ('provider-deleted',f"UPDATE auth.users SET deleted_at=now() WHERE id='{AUTH}'",f"UPDATE auth.users SET deleted_at=NULL WHERE id='{AUTH}'"),
                ('provider-aal-loss',f"UPDATE auth.sessions SET aal='aal1' WHERE id='{PROVIDER}'",f"UPDATE auth.sessions SET aal='aal2' WHERE id='{PROVIDER}'"),
                ('provider-expired',f"UPDATE auth.sessions SET not_after=now()-interval '1 second' WHERE id='{PROVIDER}'",f"UPDATE auth.sessions SET not_after=now()+interval '1 hour' WHERE id='{PROVIDER}'"),
            ]:
                self.q(label+'-setup',mutation,user='supabase_admin')
                self.call(label+'-new',target=101,request=300+len(self.checks),expected='NATIVE_FORBIDDEN')
                for action in ('user.suspend','user.unsuspend','post.takedown','post.restore'):self.replay(label+'-'+action,action=action,expected='NATIVE_FORBIDDEN')
                self.q(label+'-restore',restore,user='supabase_admin')
            for label,ctx in [('wrong-app',{'app_id':'other'}),('wrong-openid',{'open_id':'other'}),('wrong-fingerprint',{'fingerprint':'d'*64}),('wrong-operator',{'operator':'00000000-0000-4000-8000-000000000999'})]:
                self.call(label,expected='NATIVE_FORBIDDEN',**ctx);self.replay(label+'-replay',expected='NATIVE_FORBIDDEN',**ctx)
            for action in ('profile.correct','stream.forceEnd','circle.home','circle.pin','membership.approve','membership.role','membership.remove','moderation.resolve','user.suspend','user.unsuspend','post.takedown','post.restore'):
                self.replay('all12-actions-'+action,action=action,target=20 if action=='moderation.resolve' else 2,circle=10 if action.startswith(('circle.','membership.','moderation.')) else None)
            self.replay('unknown-action-refused',action='unsupported',expected='NATIVE_BAD_REQUEST')
            self.replay('nonpositive-safety-target-refused',target=0,expected='NATIVE_BAD_REQUEST')
            self.q('circle-authority-loss',"DELETE FROM circles_app.memberships WHERE \"userId\"=1")
            self.replay('old-circle-scope-still-refused',action='circle.home',target=10,circle=10,expected='NATIVE_FORBIDDEN')
            self.q('circle-authority-restore',"INSERT INTO circles_app.memberships(\"circleId\",\"userId\",role) VALUES(10,1,'owner')")
            history=self.q('moderation-history-before',"SELECT jsonb_build_object('case',(SELECT row_to_json(c) FROM circles_app.\"moderationCases\" c WHERE id=20),'action',(SELECT row_to_json(a) FROM circles_app.\"moderationActions\" a WHERE \"caseId\"=20),'appeal',(SELECT row_to_json(a) FROM circles_app.\"moderationAppeals\" a WHERE id=30)) LIMIT 1;")
            for label,held,later in [('case-before-hold','circles_app."moderationCases" WHERE id=20','circles_app."contentTakedowns" WHERE "targetId"=102'),('appeal-before-hold','circles_app."moderationAppeals" WHERE id=30','circles_app."contentTakedowns" WHERE "targetId"=102'),('hold-before-post','circles_app."contentTakedowns" WHERE "targetId"=102','circles_app.posts WHERE id=102')]:
                self.lock_order(label,held,later)
                self.q(label+'-replacement-hold',"INSERT INTO circles_app.\"contentTakedowns\"(\"targetType\",\"targetId\",reason,source) VALUES('post',102,'later independent hold','admin')")
            if history!=self.q('moderation-history-after',"SELECT jsonb_build_object('case',(SELECT row_to_json(c) FROM circles_app.\"moderationCases\" c WHERE id=20),'action',(SELECT row_to_json(a) FROM circles_app.\"moderationActions\" a WHERE \"caseId\"=20),'appeal',(SELECT row_to_json(a) FROM circles_app.\"moderationAppeals\" a WHERE id=30)) LIMIT 1;"):raise RuntimeError('Restore rewrote moderation history')
            self.checks.append('native-restore-does-not-rewrite-case-action-appeal-history')
            self.race('actor-demotion-race',"UPDATE circles_app.users SET role='user' WHERE id=1",target=101,expected='NATIVE_FORBIDDEN')
            self.q('actor-restored',"UPDATE circles_app.users SET role='admin' WHERE id=1")
            self.race('purge-stamp-race',"UPDATE circles_app.\"contentTakedowns\" SET \"purgedAt\"=now() WHERE \"targetId\"=108",target=108,expected='NATIVE_CONFLICT')
            self.race('post-deletion-race','DELETE FROM circles_app.posts WHERE id=107',target=107,expected='NATIVE_CONFLICT')
            holder=self.spawn('provider-during-hold-holder','BEGIN; SELECT 1 FROM circles_app."contentTakedowns" WHERE "targetId"=106 FOR UPDATE; SELECT pg_sleep(0.9); COMMIT;')
            self.wait_activity('provider-during-hold-holder',"wait_event='PgSleep'")
            pending=self.spawn('provider-during-hold-call',self.call_sql(target=106,request=880),user='fixture_superuser')
            self.wait_activity('provider-during-hold-call',"wait_event_type='Lock'")
            self.q('provider-loss-during-native-wait',f"UPDATE auth.users SET banned_until=now()+interval '1 hour' WHERE id='{AUTH}'",user='supabase_admin')
            self.finish_child(holder);self.finish_child(pending,expected='NATIVE_FORBIDDEN')
            self.check('provider-loss-after-hold-wait-no-effects',"EXISTS(SELECT 1 FROM circles_app.\"contentTakedowns\" WHERE \"targetId\"=106) AND NOT EXISTS(SELECT 1 FROM circles_admin.audit WHERE request_id='00000000-0000-4000-8000-000000000880')")
            self.q('provider-restored-after-wait',f"UPDATE auth.users SET banned_until=NULL WHERE id='{AUTH}'",user='supabase_admin')
            for role in ('anon','authenticated','service_role','circles_app_runtime'):
                self.q('function-denial-'+role,'SET ROLE '+role+'; SELECT circles_admin.native_post_removal_hold(102)',expected='permission denied');self.checks.append('function-denial-'+role)
            self.q('runtime-no-direct-delete','SET ROLE circles_admin_runtime; DELETE FROM circles_app."contentTakedowns"',expected='permission denied');self.checks.append('runtime-no-direct-source-delete')
            self.check('no-clock-update-or-source-audit-mutation',"NOT has_column_privilege('circles_admin_native_executor','circles_app.\"contentTakedowns\"','purgeAfter','UPDATE') AND NOT has_column_privilege('circles_admin_native_executor','circles_app.\"contentTakedowns\"','createdAt','UPDATE') AND NOT has_table_privilege('circles_admin_native_executor','circles_app.\"safetyAdminActions\"','UPDATE,DELETE,TRUNCATE')")
            hold=json.loads(self.q('sealed-hold-reader','SET ROLE circles_admin_runtime; SELECT circles_admin.native_post_removal_hold(102)'))
            if set(hold)!=set(('source','removedAt','purgeAfter','purgedAt','appealPending')) or hold['appealPending'] is not True:raise RuntimeError('Hold DTO differs')
            self.checks.append('both-sealed-restore-and-hold-reader')
            (self.output/'catalog.json').write_text(json.dumps(json.loads(self.q('final-catalog',source.capture_sql())),indent=2)+'\n')
            (self.output/'authority.json').write_text(json.dumps(json.loads(self.q('final-authority',source.EXTENDED_SQL)),indent=2)+'\n')
            saved=self.env
            self.env={**saved,'HOME':'/home/ubuntu','PATH':'/home/ubuntu/.nvm/versions/node/v22.23.4/bin:/usr/bin:/bin','CIRCLES_G11_TEST_SOCKET':str(self.clusters['g11']['path'])}
            try:self.run('actual-source-consumer-tests',['/home/ubuntu/.nvm/versions/node/v22.23.4/bin/node','/home/ubuntu/Circles/node_modules/vitest/vitest.mjs','run','--root','/home/ubuntu/Circles','tests/g11-restore-hold.test.ts'],timeout=120)
            finally:self.env=saved
            result['success']=True
        except Exception as caught:
            error=str(caught);result['error']=error
        finally:
            for child,output,path in self.children:
                if child.poll() is None:os.killpg(child.pid,signal.SIGKILL);child.wait(timeout=10)
                if not output.closed:output.close()
            cleanup,errors=self.cleanup();result['cleanup']=cleanup;result['cleanupErrors']=errors
            if errors:result['success']=False
            (self.output/'results.json').write_text(json.dumps(result,indent=2)+'\n');self.log.close()
        if error or result['cleanupErrors']:raise RuntimeError(error or '; '.join(result['cleanupErrors']))
        print(f'PASS {len(self.checks)} actual SQL checks; owned PG stopped/removed',flush=True)
        return result


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',required=True)
    parser.add_argument('--inject-failure',choices=['after-start','after-install'])
    parser.add_argument('--historical-hold',action='store_true')
    args=parser.parse_args()
    try:
        Drill(args.output,args.inject_failure,args.historical_hold).execute_drill()
    except Exception as error:
        print('FAIL '+str(error),flush=True)
        return 1
    return 0


if __name__=='__main__':
    raise SystemExit(main())
