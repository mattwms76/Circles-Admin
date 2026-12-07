#!/usr/bin/env python3
# Author: Grok
"""Finite current-FORCE49 binding and central capability integration, no DSN input."""
import argparse, importlib.util, json, os, re, signal, subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('source',ROOT/'scripts/rehearse-source-b22afaf8.py')
source=importlib.util.module_from_spec(spec);spec.loader.exec_module(source)
NODE=Path('/home/ubuntu/.nvm/versions/node/v22.13.0/bin/node')
BINDER=ROOT/'integration/prepared-cross-app-20261205/000_current_source_binding.sql'

class Drill(source.Rehearsal):
    def install(self,label,path,expected=None):
        file=self.output/(label+'.sql');file.write_bytes(source.APPROVAL.encode()+path.read_bytes())
        return self.sql('central',label,file=file,expected=expected)
    def execute_drill(self,inject_failure=None,hold=True,rehearse_owner_cleanup=False):
        if self.output.exists() or ROOT in self.output.parents or self.output in ROOT.parents:
            raise ValueError('Evidence must be new and outside repository')
        if os.geteuid()==0:raise ValueError('Unprivileged OS user required')
        for program in ('postgres','initdb','pg_ctl','psql'):
            version=subprocess.run([str(source.BIN/program),'--version'],env=self.env,capture_output=True,check=True,timeout=10).stdout.decode().strip()
            if version!=f'{program} (PostgreSQL) 17.11':raise ValueError('Fixed PG17.11 required')
        self.output.mkdir(mode=0o700,parents=True);self.log=(self.output/'rehearsal.log').open('w')
        result={'success':False,'proof':'actual PG17.11 completed current49 fixture -> NEW binder -> exact capability functions; synthetic local roles only','historicalHold':hold,'g08OwnerCleanupRehearsalOnly':rehearse_owner_cleanup,'steps':self.steps};error=None
        try:
            fixture=ROOT/source.FIXTURE
            if source.digest(fixture.read_bytes())!='ef1d2d921e11b628f84183e708f778ab16cb6aa1124769e291f51092a1357b55':raise ValueError('Immutable fixture changed')
            self.start('central')
            if inject_failure=='after-start':raise RuntimeError('Injected failure after owned start')
            # Whole fixture applied as-is. No splitting/interposed old004; FORCE49 exists first.
            self.sql('central','whole-already-current-fixture',file=fixture)
            self.install('handoff0004',ROOT/'drizzle/migrations/0004_admin_review_handoffs.sql')
            self.sql('central','old004-refuses-current-FORCE49',file=ROOT/'integration/prepared-security-20261027/004_native_application_binding.sql',expected='changed its preserved RLS setting')
            for label,mutation,restore,expected in [
                ('column-default','ALTER TABLE circles_app."accountSuspensions" ALTER COLUMN "createdAt" DROP DEFAULT','ALTER TABLE circles_app."accountSuspensions" ALTER COLUMN "createdAt" SET DEFAULT now()','exact49 catalog preflight refused'),
                ('extra-policy','CREATE POLICY central_bad ON circles_app.users FOR SELECT TO circles_admin_runtime USING(true)','DROP POLICY central_bad ON circles_app.users','exact49 catalog preflight refused'),
                ('legacy-body',"CREATE OR REPLACE FUNCTION circles_admin.native_circle_home_read(uuid,text,text,integer) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,circles_admin,circles_app AS $$ BEGIN RETURN '{}'::jsonb; END $$",None,'immutable legacy body refused'),
            ]:
                if restore is None:
                    original=self.sql('central','legacy-body-save',query="SELECT pg_get_functiondef('circles_admin.native_circle_home_read(uuid,text,text,integer)'::regprocedure) LIMIT 1;")
                    restore=original
                    mutation=re.sub(r"AS \$function\$(.*?)\$function\$", "AS $function$ BEGIN RETURN '{}'::jsonb; END $function$", original, flags=re.S)
                self.sql('central',label+'-setup',query=mutation,user='fixture_superuser')
                before=self.sql('central',label+'-before',query=source.EXTENDED_SQL)
                self.install(label+'-binder-refusal',BINDER,expected)
                after=self.sql('central',label+'-after',query=source.EXTENDED_SQL)
                if before!=after:raise RuntimeError('Binder refusal did not rollback all authority metadata')
                self.sql('central',label+'-restore',query=restore,user='fixture_superuser')
            self.install('new-current-FORCE49-binder',BINDER)
            self.install('current-binder-repeat-refused',BINDER,'immutable legacy body refused')
            self.install('identity0012',ROOT/'drizzle/migrations/0012_admin_source_identity_boundary.sql')
            if hold:self.install('immutable-optional-hold001-before-new-workers',ROOT/'integration/prepared-removal-hold-20261203/001_native_removal_hold.sql')
            for file in ['002_native_account_safety.sql','003_native_post_takedown.sql','004_native_restore_replay.sql','005_retained_metrics.sql']:
                self.install('prepared-'+file,ROOT/'integration/prepared-cross-app-20261205'/file)
            if rehearse_owner_cleanup:
                # Explicit owned-fixture correction only. Original005 remains untouched.
                # Preserve the root creator ADMIN edge and remove just the inert
                # self-granted edge left by original005's SET-option cleanup.
                self.sql('central','rehearsal-only-remove-G08-inert-self-grant',query='REVOKE circles_admin_native_executor FROM postgres GRANTED BY postgres;')
            facts=self.sql('central','force-and-cleanup-role-facts' ,query="SELECT jsonb_build_object('force49',(SELECT count(*)=49 AND bool_and(relrowsecurity AND relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' AND c.relkind='r'),'executorCreate',has_schema_privilege('circles_admin_native_executor','circles_admin','CREATE'),'ownerSet',pg_has_role('postgres','circles_admin_native_executor','SET'),'runtimeMember',pg_has_role('circles_admin_runtime','circles_admin_native_executor','MEMBER')) LIMIT 1;")
            if json.loads(facts)!={'force49':True,'executorCreate':False,'ownerSet':False,'runtimeMember':False}:raise RuntimeError('FORCE or transient membership cleanup mismatch')
            result['roleFacts']=json.loads(facts)
            if inject_failure=='after-install':raise RuntimeError('Injected failure after owned install')
            env=self.env.copy();env.update({'PATH':str(NODE.parent)+':/usr/bin:/bin','CENTRAL_SOCKET':str(self.clusters['central']['path']),'CENTRAL_OWNER_PID':str(os.getpid()),'CENTRAL_EVIDENCE':str(self.output),'CENTRAL_HOLD':str(hold).lower()})
            oldenv=self.env;self.env=env
            try:self.run('fresh-production-capability-checks',[str(NODE),str(ROOT/'node_modules/tsx/dist/cli.mjs'),str(ROOT/'server/admin/parity-capabilities.pg17.ts')],timeout=90)
            finally:self.env=oldenv
            result['capabilityChecks']=json.loads((self.output/'capability-results.json').read_text())
            result['success']=True
        except BaseException as exc:
            error=exc;result['errorCategory']=type(exc).__name__;result['error']=str(exc)
        finally:
            cleanup,errors=self.cleanup();result['cleanup']=cleanup
            if errors:result['success']=False;result['cleanupErrors']=errors
            (self.output/'results.json').write_text(json.dumps(result,indent=2)+'\n');self.log.close()
        if error:raise error
        if not result['success']:raise RuntimeError('Owned cleanup failed')
        print('PASS actual central binder/capability rehearsal',flush=True)

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--output',required=True);parser.add_argument('--without-hold',action='store_true');parser.add_argument('--rehearse-owner-cleanup',action='store_true');parser.add_argument('--inject-failure',choices=['after-start','after-install']);args=parser.parse_args()
    for sig in (signal.SIGINT,signal.SIGTERM):signal.signal(sig,lambda *_: (_ for _ in ()).throw(KeyboardInterrupt()))
    Drill(source.validate_path(args.output,'output')).execute_drill(args.inject_failure,not args.without_hold,args.rehearse_owner_cleanup)
if __name__=='__main__':main()
