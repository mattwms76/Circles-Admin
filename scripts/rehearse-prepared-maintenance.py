#!/usr/bin/env python3
# Author: Grok
"""Isolated synthetic PostgreSQL rehearsal. Never accepts a deployment DSN."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import uuid

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output',required=True,help='New private evidence directory outside the repository')
parser.add_argument('--postgres-bin',default='/usr/lib/postgresql/16/bin')
parser.add_argument('--psql-bin',help='Optional local PostgreSQL client binary; records client/server versions separately')
parser.add_argument('--psql-libdir',help='Optional private libpq directory for the supplied client; no other environment is forwarded')
parser.add_argument('--node',default='node')
args=parser.parse_args()
REPO=Path(__file__).resolve().parents[1]
MIGRATIONS=REPO/'integration/prepared-maintenance-20261027'
OUTPUT=Path(args.output).expanduser().resolve()
if OUTPUT==REPO or REPO in OUTPUT.parents:
    parser.error('Evidence must remain outside the repository')
if OUTPUT.exists() and any(OUTPUT.iterdir()):
    parser.error('Choose a new/empty evidence directory; previous evidence is not overwritten')
OUTPUT.mkdir(parents=True,exist_ok=True)
BIN=Path(args.postgres_bin).expanduser().resolve()
PSQL=Path(args.psql_bin).expanduser().resolve() if args.psql_bin else BIN/'psql'
if not PSQL.is_file() or not os.access(PSQL,os.X_OK):
    parser.error('A working local PostgreSQL client is required')
PSQL_LIBDIR=Path(args.psql_libdir).expanduser().resolve() if args.psql_libdir else None
if PSQL_LIBDIR is not None and (not PSQL_LIBDIR.is_dir() or not (PSQL_LIBDIR/'libpq.so.5').is_file()):
    parser.error('--psql-libdir must contain the private libpq.so.5 fixture library')
NODE=Path(shutil.which(args.node) or args.node).expanduser().resolve()
if not NODE.is_file() or not os.access(NODE,os.X_OK):
    parser.error('A working local Node executable is required')
ENV={'HOME':str(Path.home()),'PATH':'/usr/local/bin:/usr/bin:/bin','LANG':'C.UTF-8','CI':'1'}
if PSQL_LIBDIR is not None:
    ENV['LD_LIBRARY_PATH']=str(PSQL_LIBDIR)
checks=[]
cluster=None
started=False
port='55439'

def run(command, input=None, ok=True):
    r=subprocess.run([str(x) for x in command],input=input,text=True,capture_output=True,env=ENV,timeout=180)
    if ok and r.returncode:
        raise RuntimeError(f'Local command failed: {command[0]}\n{r.stderr[-6000:]}\n{r.stdout[-2000:]}')
    return r

def psql(sql=None,file=None,role='postgres',ok=True):
    cmd=[PSQL,'-X','-h',cluster,'-p',port,'-U',role,'-d','postgres','-v','ON_ERROR_STOP=1','-q','-t','-A']
    if file:cmd+=['-f',file]
    else:cmd+=['-c',sql]
    return run(cmd,ok=ok)

def query(sql):
    output=psql(sql=sql).stdout.strip()
    if output=='t':return True
    if output=='f':return False
    return json.loads(output) if output else None

def check(label,condition):
    if not condition:raise AssertionError(label)
    checks.append(label)
    print('PASS '+label,flush=True)

def failed(sql=None,file=None,role='postgres',expected=None):
    r=psql(sql=sql,file=file,role=role,ok=False)
    return r.returncode!=0 and (expected is None or expected in r.stderr)

def function_metadata():
    return query("SELECT jsonb_agg(to_jsonb(x) ORDER BY x.proname) FROM (SELECT p.proname,p.prosrc,p.proowner,p.proacl,p.prosecdef,p.prorettype,p.prolang,p.proconfig FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname IN ('touch_updated_at','reject_audit_mutation') LIMIT 10) x LIMIT 1")

def policies():
    return query("SELECT jsonb_agg(to_jsonb(x) ORDER BY x.schemaname,x.tablename,x.policyname) FROM (SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_catalog.pg_policies WHERE schemaname IN ('circles_admin','circles_app') LIMIT 300) x LIMIT 1")

def privilege_snapshot():
    return query("SELECT jsonb_agg(to_jsonb(x) ORDER BY x.schema_name,x.table_name,x.attnum) FROM (SELECT n.nspname AS schema_name,c.relname AS table_name,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,a.attnum,a.attacl FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped WHERE n.nspname IN ('circles_app','circles_admin') AND c.relkind='r' LIMIT 500) x LIMIT 1")

try:
    assert hashlib.sha256((REPO/'integration/circles-admin-security-install.sql').read_bytes()).hexdigest()=='db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5'
    for name in ('001_admin_trigger_search_paths.sql','002_high_priority_fk_indexes.sql','003_consolidate_duplicate_rls.sql'):
        assert (MIGRATIONS/name).is_file(),name
    cluster=Path(tempfile.mkdtemp(prefix='circles-admin-rehearsal.',dir='/tmp'))
    run([BIN/'initdb','-D',cluster/'data','-U','fixture_superuser','--auth=trust','--no-locale','--encoding=UTF8'])
    run([BIN/'pg_ctl','-D',cluster/'data','-l',cluster/'server.log','-o',f'-k {cluster} -p {port} -c listen_addresses=','start'])
    started=True
    check('fixture has no TCP listener',psql(sql='SHOW listen_addresses',role='fixture_superuser').stdout.strip()=='')
    psql(sql='CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;',role='fixture_superuser')
    psql(sql='CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;')
    psql(file=REPO/'fixtures/circles-current-schema.sql')
    psql(file=REPO/'fixtures/supabase-auth.sql')
    psql(file=REPO/'integration/circles-admin-security-install.sql')
    baseline_privileges=privilege_snapshot()
    before_functions=function_metadata()
    before_policies=policies()
    check('fixture source index baseline is 70',query("SELECT count(*) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' LIMIT 1")==70)
    check('fixture source policy baseline is 96',sum(x['schemaname']=='circles_app' for x in before_policies)==96)

    # Reject a drifted security mode before either function configuration changes.
    psql(sql='ALTER FUNCTION circles_admin.touch_updated_at() SECURITY DEFINER;')
    check('search-path migration rejects SECURITY DEFINER drift',failed(file=MIGRATIONS/'001_admin_trigger_search_paths.sql',expected='postgres-owned SECURITY INVOKER'))
    check('failed helper guard leaves both paths unset',all(x['proconfig'] is None for x in function_metadata()))
    psql(sql='ALTER FUNCTION circles_admin.touch_updated_at() SECURITY INVOKER;')
    psql(file=MIGRATIONS/'001_admin_trigger_search_paths.sql')
    after_functions=function_metadata()
    check('both helper paths fixed to pg_catalog',all(x['proconfig']==['search_path=pg_catalog'] for x in after_functions))
    check('helper bodies/owners/ACLs/security/language/result types unchanged',[{k:v for k,v in x.items() if k!='proconfig'} for x in before_functions]==[{k:v for k,v in x.items() if k!='proconfig'} for x in after_functions])
    psql(file=MIGRATIONS/'001_admin_trigger_search_paths.sql')
    check('helper migration guarded replay is unchanged',function_metadata()==after_functions)

    # The policy file must fail atomically if a candidate or canonical drifts.
    psql(sql='ALTER POLICY circles_admin_read_users ON circles_app.users USING (false);')
    check('policy migration rejects candidate predicate drift',failed(file=MIGRATIONS/'003_consolidate_duplicate_rls.sql',expected='pre-drop RLS policy guard failed'))
    check('failed policy guard does not remove other duplicates',len(policies())==len(before_policies))
    psql(sql='ALTER POLICY circles_admin_read_users ON circles_app.users USING (true);')
    saved_insert=next(x for x in before_policies if x['policyname']=='circles_admin_runtime_audit_insert')['with_check']
    psql(sql='ALTER POLICY circles_admin_runtime_audit_insert ON circles_admin.audit WITH CHECK (true);')
    check('policy migration rejects broadened canonical audit predicate',failed(file=MIGRATIONS/'003_consolidate_duplicate_rls.sql',expected='pre-drop RLS policy guard failed'))
    altered_literal=saved_insert.replace("'active'","'a c t i v e'")
    psql(sql=f'ALTER POLICY circles_admin_runtime_audit_insert ON circles_admin.audit WITH CHECK ({altered_literal});')
    check('policy guard preserves quoted literal whitespace',failed(file=MIGRATIONS/'003_consolidate_duplicate_rls.sql',expected='pre-drop RLS policy guard failed'))
    psql(sql=f'ALTER POLICY circles_admin_runtime_audit_insert ON circles_admin.audit WITH CHECK ({saved_insert});')
    psql(file=MIGRATIONS/'003_consolidate_duplicate_rls.sql')
    after_policies=policies()
    removed={(x['schemaname'],x['tablename'],x['policyname']) for x in before_policies}-{(x['schemaname'],x['tablename'],x['policyname']) for x in after_policies}
    expected={('circles_app',table,'circles_admin_read_'+table.lower()) for table in ['users','profiles','circles','memberships','posts','comments','reports','reactions','streams','liveViewers']}
    expected|={('circles_admin','audit','circles_admin_parity_audit_read'),('circles_admin','audit','circles_admin_parity_audit_append')}
    check('exactly twelve enumerated duplicate policies removed',removed==expected)
    check('all remaining policies unchanged',after_policies==[x for x in before_policies if (x['schemaname'],x['tablename'],x['policyname']) not in removed])
    check('source policy successor count is 86',sum(x['schemaname']=='circles_app' for x in after_policies)==86)
    check('admin policy successor count is 26',sum(x['schemaname']=='circles_admin' for x in after_policies)==26)
    psql(file=MIGRATIONS/'003_consolidate_duplicate_rls.sql')
    check('policy migration guarded replay unchanged',policies()==after_policies)

    # Synthetic operators and source identities for trigger/audit behavior only.
    psql(sql="INSERT INTO circles_app.users(id,\"openId\",name,role) VALUES(101,'migration-fixture-owner','Fixture Owner','admin'),(102,'migration-fixture-analyst','Fixture Analyst','user'); INSERT INTO circles_admin.operators(id,name,email,open_id,role,status) VALUES('11111111-1111-4111-8111-111111111111','Fixture Owner','owner@example.invalid','migration-fixture-owner','owner','active'),('22222222-2222-4222-8222-222222222222','Fixture Analyst','analyst@example.invalid','migration-fixture-analyst','analyst','active');")
    psql(sql="UPDATE circles_admin.operators SET last_active_at=now(),updated_at='2000-01-01' WHERE id='22222222-2222-4222-8222-222222222222';",role='circles_admin_runtime')
    check('runtime-authorized metadata UPDATE still invokes fixed-path timestamp trigger',query("SELECT updated_at > '2020-01-01' FROM circles_admin.operators WHERE id='22222222-2222-4222-8222-222222222222' LIMIT 1") is True)
    psql(sql="UPDATE circles_admin.operators SET name='Fixture Analyst Updated',updated_at='2000-01-01' WHERE id='22222222-2222-4222-8222-222222222222';")
    check('timestamp trigger still overwrites supplied update timestamp',query("SELECT updated_at > '2020-01-01' FROM circles_admin.operators WHERE id='22222222-2222-4222-8222-222222222222' LIMIT 1") is True)
    columns=query("SELECT jsonb_agg(to_jsonb(x)) FROM (SELECT column_name,is_nullable,column_default FROM information_schema.columns WHERE table_schema='circles_admin' AND table_name='audit' ORDER BY ordinal_position LIMIT 30) x LIMIT 1")
    (OUTPUT/'fixture-audit-columns.json').write_text(json.dumps(columns,indent=2)+'\n')
    # Audit row shape is sourced from the exact baseline migration.
    def audit_insert(actor,role):
        return f"INSERT INTO circles_admin.audit(id,actor_operator_id,actor_name,actor_role,request_id,action,target_kind,target_id,note) VALUES('{uuid.uuid4()}','{actor}','Fixture Analyst','{role}','{uuid.uuid4()}','migration.fixture','fixture','fixture','Synthetic migration rehearsal')"
    psql(sql=audit_insert('22222222-2222-4222-8222-222222222222','analyst'),role='circles_admin_runtime')
    check('matching active operator audit INSERT still allowed',query("SELECT count(*) FROM circles_admin.audit WHERE action='migration.fixture' LIMIT 1")==1)
    check('audit INSERT rejects mismatched declared role',failed(sql=audit_insert('22222222-2222-4222-8222-222222222222','owner'),role='circles_admin_runtime',expected='row-level security policy'))
    check('audit INSERT rejects nonexistent operator',failed(sql=audit_insert('33333333-3333-4333-8333-333333333333','analyst'),role='circles_admin_runtime',expected='row-level security policy'))
    psql(sql="UPDATE circles_admin.operators SET status='revoked' WHERE id='22222222-2222-4222-8222-222222222222';")
    check('audit INSERT rejects inactive operator',failed(sql=audit_insert('22222222-2222-4222-8222-222222222222','analyst'),role='circles_admin_runtime',expected='row-level security policy'))
    for command in ('UPDATE circles_admin.audit SET note=note','DELETE FROM circles_admin.audit','TRUNCATE circles_admin.audit'):
        check('runtime audit mutation denied: '+command.split()[0],failed(sql=command,role='circles_admin_runtime',expected='permission denied'))
        check('owner audit immutable trigger rejects: '+command.split()[0],failed(sql=command,expected='circles_admin.audit is immutable'))
    check('runtime cannot read private source messages',failed(sql='SELECT text FROM circles_app.messages LIMIT 1',role='circles_admin_runtime',expected='permission denied'))
    check('runtime source role UPDATE remains denied',failed(sql="UPDATE circles_app.users SET role='admin' WHERE id=102",role='circles_admin_runtime',expected='permission denied'))

    # psql -f executes each CREATE INDEX CONCURRENTLY as a separate top-level statement.
    psql(sql='CREATE INDEX messages_author_idx ON circles_app.messages ("conversationId");')
    check('index preflight rejects a wrong-definition name collision',failed(file=MIGRATIONS/'002_high_priority_fk_indexes.sql',expected='already occupied'))
    check('failed index preflight does not partially build other indexes',query("SELECT count(*) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' LIMIT 1")==71)
    psql(sql='DROP INDEX circles_app.messages_author_idx;')
    psql(file=MIGRATIONS/'002_high_priority_fk_indexes.sql')
    newindexes=query("SELECT jsonb_agg(to_jsonb(x) ORDER BY x.index_name) FROM (SELECT t.relname AS table_name,i.relname AS index_name,x.indisvalid,x.indisready,pg_catalog.pg_get_indexdef(i.oid) AS definition FROM pg_catalog.pg_index x JOIN pg_catalog.pg_class i ON i.oid=x.indexrelid JOIN pg_catalog.pg_class t ON t.oid=x.indrelid JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='circles_app' AND i.relname IN ('messages_author_idx','comments_author_idx','reports_reporter_idx','moderation_cases_subject_user_idx') LIMIT 10) x LIMIT 1")
    check('four concurrent indexes are valid and ready',len(newindexes)==4 and all(x['indisvalid'] and x['indisready'] for x in newindexes))
    check('source index successor count is 74',query("SELECT count(*) FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='circles_app' LIMIT 1")==74)
    check('index rerun fails safely rather than accepting arbitrary existing names',failed(file=MIGRATIONS/'002_high_priority_fk_indexes.sql',expected='already occupied'))
    check('all table/column ACLs and RLS flags unchanged',privilege_snapshot()==baseline_privileges)
    check('all policies unchanged by index creation',policies()==after_policies)
    (OUTPUT/'fixture-new-indexes.json').write_text(json.dumps(newindexes,indent=2)+'\n')
    fixture_env=ENV|{'REHEARSAL_SOCKET':str(cluster),'VITE_APP_ID':'circles-admin-rehearsal','CIRCLES_ADMIN_APP_ID':'circles-admin-rehearsal','REHEARSAL_OUTPUT_DIR':str(OUTPUT)}
    boundary=subprocess.run([str(NODE),str(REPO/'node_modules/tsx/dist/cli.mjs'),str(REPO/'scripts/rehearse-prepared-maintenance-catalog.ts')],cwd=REPO,text=True,capture_output=True,env=fixture_env,timeout=120)
    (OUTPUT/'fixture-contract-cli.log').write_text(boundary.stdout+boundary.stderr)
    check('legacy native seal is exact; the 74-index read contract is ready while the exact twelve uninstalled successor write gates remain fail-closed',boundary.returncode==0)
    result={'status':'passed','postgres_version':run([BIN/'postgres','--version']).stdout.strip(),'postgres_server_version':psql(sql='SHOW server_version').stdout.strip(),'psql_client_version':run([PSQL,'--version']).stdout.strip(),'postgres_server_bin':str(BIN),'psql_client_bin':str(PSQL),'production_postgres_version':'17.11 (prior audit)','version_mismatch_disclosed':False,'executed_assertions':len(checks),'checks':checks,'production_connections':False,'production_changes':False,'synthetic_fixture_only':True,'real_http_session_or_provider_tested':False}
except BaseException as error:
    result={'status':'failed','error':str(error),'executed_assertions':len(checks),'checks':checks,'production_connections':False,'production_changes':False}
    print('FAILED '+str(error),flush=True)
finally:
    cleanup_ok=True
    if started:
        stop=run([BIN/'pg_ctl','-D',cluster/'data','-m','immediate','stop'],ok=False)
        cleanup_ok=stop.returncode==0
    if cluster and cluster.exists():shutil.rmtree(cluster)
    result['cleanup_complete']=cleanup_ok and (not cluster or not cluster.exists())
    if not result['cleanup_complete']:result['status']='failed'
    (OUTPUT/'rehearsal-results.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps({k:v for k,v in result.items() if k!='checks'}),flush=True)
    if result['status']!='passed':raise SystemExit(1)
