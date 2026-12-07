#!/usr/bin/env python3
# Author: Grok
"""Owned finite approved-product HTTP acceptance; no remote URL/DSN inputs.

Actual Express/routes/services/source/native SQL. SDK identity, pool acquisition,
provider TOTP issuance and immutable source platform/Auth/cron seams are synthetic.
Never alters packages, applied history, provider accounts, Git or shared services.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
APP = ROOT.parent/'Circles'
NODE = Path('/home/ubuntu/.nvm/versions/node/v22.23.4/bin/node')

def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

source = load('approved_http_source', ROOT/'scripts/rehearse-source-b22afaf8.py')
native = load('approved_http_installers', ROOT/'scripts/rehearse-approved-products-native.py')

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def source_hashes():
    hashes = {}
    for repo, dirs in [(ROOT, ('server','shared','integration','drizzle','scripts')),
                       (APP, ('server','shared','operations','drizzle'))]:
        for directory in dirs:
            for path in sorted((repo/directory).rglob('*')):
                if path.is_file() and not path.is_symlink() and path.suffix in ('.ts','.tsx','.json','.sql','.py','.mjs'):
                    hashes[str(path)] = sha(path)
        for name in ('package.json','pnpm-lock.yaml'):
            hashes[str(repo/name)] = sha(repo/name)
    hashes[str(ROOT/'vitest.approved-products.config.ts')] = sha(ROOT/'vitest.approved-products.config.ts')
    for path in (APP/'vitest.approved-products-cross-app.config.mts',APP/'tests/approved-products-cross-app.acceptance.ts'):
        if path.is_file(): hashes[str(path)] = sha(path)
    return hashes

class Owned(source.Rehearsal):
    def cleanup(self):
        # Do not stop a process unless marker, PID and data directory are exact.
        for name, record in self.clusters.items():
            path = record['path']
            pidfile = path/'data/postmaster.pid'
            if pidfile.exists():
                fields = pidfile.read_text().splitlines()
                if len(fields)<2 or fields[1] != str(path/'data') or not fields[0].isdigit():
                    return {name: {'removed': False}}, ['Owned postmaster PID/data identity mismatch']
                pid = int(fields[0])
                proc = Path(f'/proc/{pid}/cmdline')
                if proc.exists():
                    args = proc.read_bytes().split(b'\0')
                    if str(source.BIN/'postgres').encode() not in args or str(path/'data').encode() not in args:
                        return {name: {'removed': False}}, ['Owned process identity mismatch']
        return super().cleanup()

def execute(output, inject_failure=None):
    output = source.validate_path(str(output), 'Evidence output')
    if output.exists() or output.parent != Path('/home/ubuntu/circles-approved-products/parent-http'):
        raise ValueError('NEW immediate owned parent-http child required')
    if os.geteuid()==0:
        raise ValueError('Unprivileged OS user required')
    harness = Owned(output)
    for binary in ('postgres','initdb','pg_ctl','psql'):
        version = subprocess.run([str(source.BIN/binary),'--version'],env=harness.env,capture_output=True,check=True,timeout=10).stdout.decode().strip()
        if version != f'{binary} (PostgreSQL) 17.11':
            raise ValueError('Fixed actual PG17.11 required')
    version = subprocess.run([str(NODE),'--version'],env=harness.env,capture_output=True,check=True,timeout=10).stdout.decode().strip()
    if version!='v22.23.4':
        raise ValueError('Fixed Node22.23.4 required')
    output.mkdir(mode=0o700,parents=True)
    harness.log=(output/'rehearsal.log').open('w')
    before=source_hashes()
    (output/'source-hashes-before.json').write_text(json.dumps(before,indent=2)+'\n')
    result={'success':False,'proof':'actual local HTTP/routes/services/catalog/native SQL; synthetic SDK/pool acquisition/TOTP issuance and source Auth/cron seams, not real MFA/native/provider/deployment',
            'steps':harness.steps,'installerHashesBefore':{},'nodeVersion':version,'operations0063':'open: actual file absent'}
    try:
        fixture=ROOT/'fixtures/circles-source-b22afaf8-schema.sql'
        if sha(fixture)!='ef1d2d921e11b628f84183e708f778ab16cb6aa1124769e291f51092a1357b55':
            raise ValueError('Immutable source fixture mismatch')
        installers=list(native.INSTALLERS)
        if len(installers)!=19 or installers[-1]!='integration/prepared-approved-products-20261205/011_native_report_threshold_authority.sql':
            raise ValueError('Reviewed exact 19-install chain drift')
        successors=list((APP/'operations/migrations').glob('0063_*.sql'))
        if len(successors)>1:
            raise ValueError('Ambiguous actual0063 successor')
        successor=successors[0] if successors else None
        if successor is not None and successor.is_file() and not successor.is_symlink() and successor.stat().st_size>0:
            installers.append('../Circles/operations/migrations/'+successor.name)
            result['operations0063']='installed actual successor; readiness only if explicit actual check executed'
        # Freeze exact installer bytes before starting, not an individually moving chain.
        inputs=[]
        for index,relative in enumerate(installers):
            path=ROOT/relative
            if not path.is_file() or path.is_symlink():
                raise ValueError('Required local installer missing')
            data=path.read_bytes()
            result['installerHashesBefore'][relative]=hashlib.sha256(data).hexdigest()
            assembled=output/(f'{index:02}-'+path.name)
            assembled.write_bytes(source.APPROVAL.encode()+data)
            inputs.append((path.name,assembled))
        harness.start('central')
        result['clusterPath']=str(harness.clusters['central']['path'])
        if inject_failure=='after-start':
            raise RuntimeError('Injected owned after-start failure')
        harness.sql('central','complete-current-source',file=fixture)
        for label,path in inputs:
            harness.sql('central','install-'+label,file=path)
        if successor is not None:
            harness.sql('central','actual0063-owner-approved-catalog-exact',query="DO $$ BEGIN IF circles_ops.approved_products_catalog_exact() IS DISTINCT FROM true THEN RAISE EXCEPTION 'actual approved product catalog unavailable'; END IF; END $$;")
            result['operations0063']='actual successor installed and owner-only approved_products_catalog_exact()=true; not provider/recovery evidence'
        if inject_failure=='after-install':
            raise RuntimeError('Injected owned after-install failure')
        catalog=json.loads(harness.sql('central','actual-product-catalog',query=source.capture_sql()))
        functions=json.loads(harness.sql('central','actual-product-functions',query=native.FUNCTION_SQL))
        (output/'actual-source-catalog.json').write_text(json.dumps(catalog,indent=2)+'\n')
        (output/'actual-product-functions.json').write_text(json.dumps(functions,indent=2)+'\n')
        helper_sql=native.FUNCTION_SQL.replace("'native_assert_report_threshold_authority')", "'native_assert_report_threshold_authority','read_mobile_report_review_threshold_v1','review_case_allowed','review_assignee_name','review_handoff_has_valid_provider_session')").replace('LIMIT 8','LIMIT 16')
        helpers=json.loads(harness.sql('central','actual-complete-approved-helpers',query=helper_sql))
        (output/'actual-approved-helpers.json').write_text(json.dumps(helpers,indent=2)+'\n')
        authority=json.loads(harness.sql('central','actual-source-authority',query=source.EXTENDED_SQL))
        (output/'actual-source-authority.json').write_text(json.dumps(authority,indent=2)+'\n')
        harness.env.update({'CIRCLES_APPROVED_HTTP_SOCKET':result['clusterPath'],'CIRCLES_APPROVED_HTTP_OWNER_PID':str(os.getpid()),
                            'CIRCLES_APPROVED_HTTP_OUTPUT':str(output),'CIRCLES_APPROVED_HTTP_OPS_INSTALLED':'true' if successor is not None else 'false',
                            'HOME':str(output/'home'),'PATH':str(NODE.parent)+':/usr/bin:/bin'})
        (output/'home').mkdir(mode=0o700)
        harness.run('actual-approved-product-HTTP-PG17',[str(NODE),str(ROOT/'node_modules/vitest/vitest.mjs'),'run','--config','vitest.approved-products.config.ts',
                   '--reporter=default','--reporter=junit','--outputFile.junit='+str(output/'junit.xml')],timeout=240)
        result['http']=json.loads((output/'http-results.json').read_text())
        app_config=APP/'vitest.approved-products-cross-app.config.mts'
        if app_config.is_file():
            harness.run('actual-app-service-equivalent-HTTP-PG17',[str(NODE),str(APP/'node_modules/vitest/vitest.mjs'),'run',
                        '--root',str(APP),'--config',str(app_config),'--reporter=default','--reporter=junit',
                        '--outputFile.junit='+str(output/'app-junit.xml')],timeout=240)
            result['appHttp']=json.loads((output/'app-http-results.json').read_text())
            harness.env['CIRCLES_APPROVED_HTTP_PHASE']='post-app'
            harness.run('actual-post-app-admin-restore-refusal-HTTP-PG17',[str(NODE),str(ROOT/'node_modules/vitest/vitest.mjs'),'run',
                        '--config','vitest.approved-products.config.ts','--reporter=default','--reporter=junit',
                        '--outputFile.junit='+str(output/'post-app-admin-junit.xml')],timeout=120)
            result['postAppAdminHttp']=json.loads((output/'http-post-app-results.json').read_text())
        result['success']=True
    except Exception as error:
        result['errorCategory']=type(error).__name__
        result['failedStep']=harness.steps[-1]['name'] if harness.steps else 'pre-start'
        raise
    finally:
        try:
            after=source_hashes()
            (output/'source-hashes-after.json').write_text(json.dumps(after,indent=2)+'\n')
            result['sourceChangedDuringRun']=[p for p in sorted(set(before)|set(after)) if before.get(p)!=after.get(p)]
            result['installerHashesAfter']={p:sha(ROOT/p) for p in result['installerHashesBefore']}
            result['installersStable']=result['installerHashesBefore']==result['installerHashesAfter']
            if result['sourceChangedDuringRun'] or not result['installersStable']:
                result['success']=False
                result['movingSourceNotCertified']=True
        except Exception as error:
            result['success']=False
            result['sourceHashCollectionError']=type(error).__name__
        finally:
            cleanup,errors=harness.cleanup()
        result['cleanup']=cleanup;result['cleanupErrors']=errors
        if errors: result['success']=False
        (output/'results.json').write_text(json.dumps(result,indent=2)+'\n')
        harness.log.close()
        if errors: raise RuntimeError('Owned cleanup failed; retained evidence')
    if not result['success']:
        raise RuntimeError('Source changed during rehearsal; not certified')

if __name__=='__main__':
    def interrupted(sig,_frame):
        raise InterruptedError(f'Owned HTTP rehearsal interrupted ({sig})')
    for sig in (signal.SIGINT,signal.SIGTERM): signal.signal(sig,interrupted)
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--inject-failure',choices=('after-start','after-install'))
    args=parser.parse_args()
    try: execute(args.output,args.inject_failure)
    except Exception as error:
        print('Approved-product HTTP rehearsal failed:',type(error).__name__,file=sys.stderr)
        sys.exit(1)
