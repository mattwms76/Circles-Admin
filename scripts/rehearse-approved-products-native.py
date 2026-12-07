#!/usr/bin/env python3
# Author: Grok
"""Finite actual source+approved-product native catalog; no DSN or remote input."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import sys

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('owned_source', ROOT/'scripts/rehearse-source-b22afaf8.py')
source = importlib.util.module_from_spec(spec)
spec.loader.exec_module(source)
INSTALLERS = [
 'integration/prepared-cross-app-20261205/000_current_source_binding.sql',
 'drizzle/migrations/0004_admin_review_handoffs.sql',
 'drizzle/migrations/0009_admin_review_assignment.sql',
 'drizzle/migrations/0010_admin_step_up_windows.sql',
 'drizzle/migrations/0012_admin_source_identity_boundary.sql',
 'integration/prepared-removal-hold-20261203/001_native_removal_hold.sql',
 'integration/prepared-cross-app-20261205/006_feature_settings_current_owner.sql',
 'integration/prepared-cross-app-20261205/002_native_account_safety.sql',
 'integration/prepared-cross-app-20261205/003_native_post_takedown.sql',
 'integration/prepared-cross-app-20261205/004_native_restore_replay.sql',
 'integration/prepared-cross-app-20261205/005_retained_metrics.sql',
 '../Circles/operations/migrations/0061_circles_source_actual49_operations.sql',
 '../Circles/operations/migrations/0062_circles_approved_product_fields.sql',
 'integration/prepared-approved-products-20261205/007_report_review_threshold.sql',
 'integration/prepared-approved-products-20261205/008_native_operator_verification.sql',
 'integration/prepared-approved-products-20261205/009_native_circle_pause.sql',
 'drizzle/migrations/0013_admin_review_assignment_origin.sql',
 'integration/prepared-approved-products-20261205/010_native_product_replay.sql',
 'integration/prepared-approved-products-20261205/011_native_report_threshold_authority.sql',
]
PRODUCTS = {
 'native_user_set_verification': ('G13', INSTALLERS[14]),
 'native_circle_set_paused': ('G14', INSTALLERS[15]),
 'native_assert_product_replay': ('productReplay', INSTALLERS[17]),
 'native_assert_report_threshold_authority': ('thresholdAuthority', INSTALLERS[18]),
}
FUNCTION_SQL = """SELECT COALESCE(jsonb_agg(item ORDER BY name),'[]'::jsonb) FROM (
 SELECT p.proname AS name,jsonb_build_object('name',p.proname,
 'argtypes',pg_catalog.oidvectortypes(p.proargtypes),'argumentNames',p.proargnames[1:p.pronargs],
 'returnType',pg_catalog.pg_get_function_result(p.oid),'language',l.lanname,'volatility',p.provolatile,
 'bodySha256',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(p.prosrc,'UTF8')),'hex'),
 'definitionSha256',pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.pg_get_functiondef(p.oid),'UTF8')),'hex'),
 'definition',pg_catalog.pg_get_functiondef(p.oid),'owner',pg_catalog.pg_get_userbyid(p.proowner),
 'config',p.proconfig,'acl',p.proacl::text,'securityDefiner',p.prosecdef) AS item
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 JOIN pg_catalog.pg_language l ON l.oid=p.prolang WHERE n.nspname='circles_admin'
 AND p.proname IN ('native_user_set_verification','native_circle_set_paused','native_assert_product_replay','native_assert_report_threshold_authority')
 ORDER BY p.proname,p.oid LIMIT 8) x LIMIT 1;"""
POLICY_SQL = """SELECT COALESCE(jsonb_agg(jsonb_build_object('schemaname',schemaname,'tablename',tablename,
 'policyname',policyname,'permissive',permissive,'roles',roles::text,'cmd',cmd,'qual',qual,'with_check',with_check)),'[]'::jsonb)
 FROM (SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_catalog.pg_policies
 WHERE schemaname='circles_app' AND policyname='circles_admin_native_users_badge_only' LIMIT 2) p LIMIT 1;"""


def execute(output, inject_failure=None):
    if output.exists() or output.resolve() != output or not str(output).startswith('/home/ubuntu/circles-approved-products/parent-native/'):
        raise ValueError('New owned approved-product evidence root required')
    if os.geteuid() == 0:
        raise ValueError('Unprivileged OS user required')
    harness = source.Rehearsal(output)
    output.mkdir(parents=True, mode=0o700)
    harness.log = (output/'rehearsal.log').open('w')
    result = {'success': False, 'proof': 'actual disposable PostgreSQL17 SQL/catalog, synthetic source/Auth/cron seams; no real provider/native/deployment', 'steps': harness.steps, 'installerHashes': {}}
    try:
        fixture = ROOT/'fixtures/circles-source-b22afaf8-schema.sql'
        if hashlib.sha256(fixture.read_bytes()).hexdigest() != 'ef1d2d921e11b628f84183e708f778ab16cb6aa1124769e291f51092a1357b55':
            raise ValueError('Immutable source fixture hash mismatch')
        harness.start('central')
        if inject_failure == 'after-start':
            raise RuntimeError('Injected after-start failure')
        harness.sql('central', 'complete-source', file=fixture)
        for index, relative in enumerate(INSTALLERS):
            path = ROOT/relative
            if not path.is_file() or path.is_symlink():
                raise ValueError('Required local installer missing')
            data = path.read_bytes()
            result['installerHashes'][relative] = hashlib.sha256(data).hexdigest()
            assembled = output/(str(index).zfill(2)+'-'+path.name)
            assembled.write_bytes(source.APPROVAL.encode()+data)
            harness.sql('central', 'install-'+path.name, file=assembled)
        if inject_failure == 'after-install':
            raise RuntimeError('Injected after-install failure')
        functions = json.loads(harness.sql('central','exact-product-functions',query=FUNCTION_SQL))
        policies = json.loads(harness.sql('central','exact-product-policies',query=POLICY_SQL))
        if len(functions) != 4 or {f['name'] for f in functions} != set(PRODUCTS) or len(policies) != 1:
            raise RuntimeError('Exact product function/policy count mismatch')
        groups = {group: [name] for name,(group,_) in PRODUCTS.items()}
        contracts = {}
        for f in functions:
            group,path = PRODUCTS[f['name']]
            variant = {k:f[k] for k in ('argtypes','argumentNames','returnType','language','volatility','bodySha256','definitionSha256')}
            variant.update({'cohort':group,'sourceSqlPath':path,'sourceSqlSha256':result['installerHashes'][path]})
            contracts[f['name']]={'group':group,'variants':[variant]}
        descriptor = {'contracts':contracts,'groups':groups,'policies':{'G13':policies,'G14':[],'productReplay':[],'thresholdAuthority':[]},
          'grants':{
           'G13':[{'schema':'circles_app','table':'users','privilege':'UPDATE','columns':['operatorVerified']},{'schema':'circles_admin','table':'audit','privilege':'SELECT','columns':['request_metadata']}],
           'G14':[{'schema':'circles_app','table':'circles','privilege':'UPDATE','columns':['paused']},{'schema':'circles_admin','table':'audit','privilege':'SELECT','columns':['request_metadata']}],
           'productReplay':[],'thresholdAuthority':[]},
          'revokedGrants':{'G13':[{'schema':'circles_app','table':'users','privilege':'UPDATE','columns':['updatedAt']}]}}
        (output/'product-capability-contracts.json').write_text(json.dumps(descriptor,indent=2)+'\n')
        (output/'product-functions.json').write_text(json.dumps(functions,indent=2)+'\n')
        catalog=json.loads(harness.sql('central','actual-full-product-catalog',query=source.capture_sql(('circles_app',))))
        (output/'product-installed-source-catalog.json').write_text(json.dumps(catalog,indent=2)+'\n')
        result['sourceColumns']=sum(len(t['columns']) for t in catalog['tables'])
        result['sourcePolicies']=sum(len(t['policies']) for t in catalog['tables'])
        for relative,expected in result['installerHashes'].items():
            if hashlib.sha256((ROOT/relative).read_bytes()).hexdigest()!=expected:
                raise RuntimeError('Installer changed during rehearsal; captured evidence not final source')
        result['success']=True
    except Exception as error:
        result['errorCategory']=type(error).__name__
        result['failedStep']=harness.steps[-1]['name'] if harness.steps else 'pre-start'
        raise
    finally:
        cleanup,errors=harness.cleanup()
        result['cleanup']=cleanup;result['cleanupErrors']=errors
        if errors: result['success']=False
        (output/'results.json').write_text(json.dumps(result,indent=2)+'\n')
        harness.log.close()
        if errors: raise RuntimeError('Owned product cleanup failed')


if __name__=='__main__':
    def interrupted(sig,_frame):
        raise InterruptedError(f'Owned product rehearsal interrupted ({sig})')
    for sig in (signal.SIGINT,signal.SIGTERM): signal.signal(sig,interrupted)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--inject-failure',choices=['after-start','after-install'])
    args=parser.parse_args()
    try: execute(args.output,args.inject_failure)
    except Exception as error:
        print('Approved-product native rehearsal failed:',type(error).__name__,file=sys.stderr)
        sys.exit(1)
