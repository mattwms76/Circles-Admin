#!/usr/bin/env python3
# Author: Grok
"""Finite immutable-source PG17.11 catalog rehearsal; no DSN or remote target input.

Only explicit platform-role/Auth and inert cron seams are synthetic. Unsupported
legacy migrations are executed unchanged in separate sessions and must refuse.
The resulting source cohort is deliberately NOT full external-platform parity.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import selectors
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
APP = Path('/home/ubuntu/Circles')
BIN = Path('/home/ubuntu/pg17/bin')
COMMIT = 'b22afaf8b0908afa7be2590e61d212f2cab58e0e'
TREE = '70f6be10ffef1f3db10e42d8b5d78113ffd8d7be'
GENERATED = 'shared/mobile-schema-source-b22afaf8.generated.json'
FIXTURE = 'fixtures/circles-source-b22afaf8-schema.sql'
PROVENANCE = 'fixtures/circles-source-b22afaf8-provenance.json'
# Explicit order, not duplicate-prefix lexical sorting. Root content-space is
# after age records AND stories, before consumers of creation-time space.
ORDER = '''drizzle/postgres/0000_circles_app.sql
operations/migrations/0001_circles_ops_daily_migration_health.sql
operations/migrations/0002_circles_auth_oauth_pending.sql
operations/migrations/0003_circles_ops_history_fallback.sql
operations/migrations/0004_circles_app_integrity.sql
operations/migrations/0005_circles_message_trigger_least_privilege.sql
operations/migrations/0006_circles_profile_onboarding.sql
operations/migrations/0007_circles_ops_onboarding_health.sql
operations/migrations/0008_circles_home.sql
operations/migrations/0009_circles_ops_circle_home_health.sql
operations/migrations/0010_circles_activity_inbox.sql
operations/migrations/0011_circles_ops_activity_health.sql
operations/migrations/0012_circles_moderation.sql
operations/migrations/0013_circles_ops_moderation_health.sql
operations/migrations/0014_circles_email_identity.sql
operations/migrations/0015_circles_publish_post_receipts.sql
operations/migrations/0016_circles_validate_constraints.sql
operations/migrations/0017_circles_dedicated_app_login.sql
operations/migrations/0017_member_features.sql
operations/migrations/0018_force_rls_and_receipt_key.sql
operations/migrations/0020_circles_admin_invoker_search_paths.sql
operations/migrations/0021_circles_duplicate_policy_consolidation.sql
operations/migrations/0023_circles_ops_policy_health.sql
operations/migrations/0024_circles_live_chat_bounds.sql
operations/migrations/0025_circles_media_upload_budget.sql
operations/migrations/0026_circles_inbox_snapshot.sql
operations/migrations/0027_circles_ops_inbox_snapshot_health.sql
operations/migrations/0029_circles_upload_reclamation.sql
operations/migrations/0030_circles_security_retention.sql
operations/migrations/0031_circles_live_history_policy.sql
operations/migrations/0033_circles_stories.sql
operations/migrations/0034_media_deletion_jobs.sql
operations/migrations/0035_moderation_appeals.sql
operations/migrations/0036_device_push_tokens.sql
operations/migrations/0037_circles_age_spaces.sql
drizzle/0005_content_space.sql
operations/migrations/0038_circles_dm_safety.sql
operations/migrations/0039_circles_platform_safety.sql
operations/migrations/0040_circles_account_deletion.sql
operations/migrations/0041_circles_push_token_unification.sql
operations/migrations/0042_circles_rate_limit_buckets.sql
operations/migrations/0043_circles_activity_moderation_kinds.sql
operations/migrations/0044_circles_deleted_live_hosts.sql
operations/migrations/0045_circles_takedown_source.sql
operations/migrations/0046_circles_block_cutoffs.sql
operations/migrations/0047_circles_media_prefix.sql
operations/migrations/0048_circles_reaction_kinds.sql
operations/migrations/0049_circles_member_audit.sql
operations/migrations/0050_circles_bans_and_shares.sql
operations/migrations/0051_circles_push_installation_ownership.sql
operations/migrations/0052_circles_live_mutes_and_schedules.sql
operations/migrations/0053_circles_teen_graduation.sql
operations/migrations/0054_circles_runtime_sequence_grants_and_deny_policies.sql
operations/migrations/0055_circles_fk_covering_indexes.sql
operations/migrations/0056_circles_safety_report_attempts.sql
operations/migrations/0057_circles_hot_path_indexes.sql
operations/migrations/0058_circles_post_video_posters.sql
operations/migrations/0059_circles_story_moderation.sql
operations/migrations/0060_circles_removed_content_hold.sql'''.splitlines()
UNSUPPORTED = {
    'operations/migrations/0016_audit_remediation.sql': 'syntax error at or near "."',
    'operations/migrations/0022_circles_publish_receipt_primary_key.sql': 'DB-11 refuses to replace incompatible existing primary key post_publish_receipts_pkey on publish receipts',
    'operations/migrations/0028_circles_legacy_public_privacy.sql': 'Legacy table contract drift: circles',
    'operations/migrations/0032_circles_app_login_activation.sql': 'A precomputed SCRAM-SHA-256 verifier is required',
}
ADMIN_INPUTS = ('fixtures/supabase-auth.sql', 'integration/circles-admin-security-install.sql')
SCHEMAS = ('circles_app', 'circles_auth', 'circles_identity', 'circles_publish',
           'circles_media', 'circles_stories', 'circles_ops', 'circles_retention', 'circles_admin')
PRELUDE = '''-- SYNTHETIC LOCAL PLATFORM SEAMS ONLY; never install on a shared database.
-- No users, sessions, provider tokens, passwords, or scheduler execution.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA cron AUTHORIZATION postgres;
CREATE TABLE cron.job (
 jobid bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
 schedule text NOT NULL, command text NOT NULL, nodename text NOT NULL DEFAULT 'localhost',
 nodeport integer NOT NULL DEFAULT 5432, database text NOT NULL DEFAULT 'postgres',
 username text NOT NULL DEFAULT 'postgres', active boolean NOT NULL DEFAULT true,
 jobname text UNIQUE
);
INSERT INTO cron.job (schedule,command,jobname)
SELECT CASE WHEN n=7 THEN '15 3 * * *' ELSE '0 0 * * *' END,
 CASE WHEN n=7 THEN 'SELECT circles_ops.run_daily_migration_health()' ELSE '-- synthetic inert platform schedule' END,
 CASE WHEN n=7 THEN 'circles-daily-migration-health-v1' ELSE 'synthetic-platform-job-'||n END
FROM generate_series(1,7) n;
CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint
LANGUAGE plpgsql SET search_path=pg_catalog AS $synthetic_cron$
DECLARE result bigint;
BEGIN
 INSERT INTO cron.job(jobname,schedule,command) VALUES ($1,$2,$3)
 ON CONFLICT(jobname) DO UPDATE SET schedule=EXCLUDED.schedule,command=EXCLUDED.command
 RETURNING jobid INTO result;
 RETURN result;
END;
$synthetic_cron$;
REVOKE ALL ON SCHEMA cron FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION cron.schedule(text,text,text) FROM PUBLIC;
-- Explicit fixture-only approval marker. Actual source owner guards are unchanged.
SET circles.dbpolicy_approval = 'DBPOLICY_OWNER_APPROVED_V1';
SET cron.timezone = 'UTC';
'''
APPROVAL = "SET circles.dbpolicy_approval='DBPOLICY_OWNER_APPROVED_V1'; SET cron.timezone='UTC';\n"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def json_bytes(value):
    return (json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode()


def catalog_bytes(value):
    # Frozen source enum arrays are short scalar strings. Match the existing
    # Admin formatter's single-line arrays without a Node dependency or any
    # SQL manipulation. This changes serialization only, never metadata.
    text = json_bytes(value).decode()
    return re.sub(r'("values": )(\[\n(?:[ \t]*"[^"\n]*",?\n)+[ \t]*\])',
                  lambda match: match[1] + json.dumps(json.loads(match[2]), ensure_ascii=False),
                  text).encode()


def validate_path(value, label):
    if not isinstance(value, str) or re.search(r'://|[\r\n\x00]', value):
        raise ValueError(f'{label} must be an absolute local path, never a URL/DSN')
    path = Path(value)
    if not path.is_absolute() or '..' in path.parts or path.resolve() != path:
        raise ValueError(f'{label} must be absolute without symlinks or traversal')
    return path


def clean_environment():
    return {'HOME': '/nonexistent', 'PATH': '/usr/bin:/bin', 'LANG': 'C.UTF-8',
            'TZ': 'UTC', 'PGPASSFILE': '/nonexistent/no-pgpass', 'PGSERVICEFILE': '/dev/null',
            'PGOPTIONS': '-c statement_timeout=30000 -c lock_timeout=2000'}


def git_bytes(path):
    return subprocess.run(['/usr/bin/git', '-C', str(APP), 'show', f'{COMMIT}:{path}'],
                          env=clean_environment(), capture_output=True, check=True,
                          timeout=15).stdout


def inventory():
    tree = subprocess.run(['/usr/bin/git', '-C', str(APP), 'rev-parse', f'{COMMIT}^{{tree}}'],
                          env=clean_environment(), capture_output=True, check=True,
                          timeout=15).stdout.decode().strip()
    if tree != TREE:
        raise ValueError('Frozen source tree changed')
    listing = subprocess.run(['/usr/bin/git', '-C', str(APP), 'ls-tree', '-r', '--name-only',
                              COMMIT, '--', 'operations/migrations', 'drizzle/postgres',
                              'drizzle/0005_content_space.sql'], env=clean_environment(),
                             capture_output=True, check=True, timeout=15).stdout.decode().splitlines()
    paths = {p for p in listing if p.endswith('.sql')}
    if paths != set(ORDER) | set(UNSUPPORTED) or len(ORDER) != len(set(ORDER)):
        raise ValueError('Explicit source order does not cover exactly the frozen PostgreSQL inventory')
    source = {p: git_bytes(p) for p in ORDER + list(UNSUPPORTED)}
    admin = {}
    for path in ADMIN_INPUTS:
        target = ROOT / path
        if target.is_symlink() or not target.is_file():
            raise ValueError('Admin prerequisite must be a regular local source file')
        admin[path] = target.read_bytes()
    if digest(admin[ADMIN_INPUTS[1]]) != '78bb368e9982ea408abd7e7410f26ec7d12353afacb5219585ff70b718d76f6a':
        raise ValueError('Immutable Admin installer changed; fresh source review required')
    return source, admin


def capture_sql(schemas=('circles_app',)):
    names = ','.join("'" + s + "'" for s in schemas)
    return f'''WITH rel AS (
 SELECT c.oid,c.relname,n.nspname,c.relrowsecurity,c.relforcerowsecurity
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ({names}) AND c.relkind IN ('r','p')
), tab AS (
 SELECT nspname,relname,jsonb_build_object(
 'table_schema',r.nspname,'table_name',r.relname,'table_type','BASE TABLE',
 'rls_enabled',r.relrowsecurity,'rls_forced',r.relforcerowsecurity,
 'columns',COALESCE((SELECT jsonb_agg(jsonb_build_object(
  'name',a.attname,'type',CASE WHEN t.typtype='e' THEN 'USER-DEFINED' ELSE pg_catalog.format_type(a.atttypid,NULL) END,
  'default',pg_catalog.pg_get_expr(d.adbin,d.adrelid),
  'identity',CASE a.attidentity WHEN 'a' THEN 'ALWAYS' WHEN 'd' THEN 'BY DEFAULT' ELSE NULL END,
  'nullable',CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END,
  'udt_name',t.typname,'udt_schema',tn.nspname,
  'maxLength',CASE WHEN t.typname IN ('varchar','bpchar') THEN a.atttypmod-4 ELSE NULL END) ORDER BY a.attnum)
 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_type t ON t.oid=a.atttypid
 JOIN pg_catalog.pg_namespace tn ON tn.oid=t.typnamespace
 LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
 WHERE a.attrelid=r.oid AND a.attnum>0 AND NOT a.attisdropped),'[]'::jsonb),
 'constraints',COALESCE((SELECT jsonb_agg(jsonb_build_object(
 'schema_name',r.nspname,'table_name',r.relname,'constraint_name',c.conname,
 'constraint_type',c.contype,'validated',c.convalidated,
 'definition',pg_catalog.pg_get_constraintdef(c.oid,true)) ORDER BY c.conname)
 FROM pg_catalog.pg_constraint c WHERE c.conrelid=r.oid),'[]'::jsonb),
 'indexes',COALESCE((SELECT jsonb_agg(jsonb_build_object(
 'table_name',r.relname,'index_name',c.relname,'is_unique',i.indisunique,
 'constraint_backed',EXISTS(SELECT 1 FROM pg_catalog.pg_constraint z WHERE z.conindid=i.indexrelid),
 'definition',pg_catalog.pg_get_indexdef(i.indexrelid)) ORDER BY c.relname)
 FROM pg_catalog.pg_index i JOIN pg_catalog.pg_class c ON c.oid=i.indexrelid
 WHERE i.indrelid=r.oid),'[]'::jsonb),
 'policies',COALESCE((SELECT jsonb_agg(jsonb_build_object(
 'schemaname',p.schemaname,'tablename',p.tablename,'policyname',p.policyname,
 'permissive',p.permissive,'roles',p.roles::text,'cmd',p.cmd,'qual',p.qual,'with_check',p.with_check)
 ORDER BY p.policyname) FROM pg_catalog.pg_policies p
 WHERE p.schemaname=r.nspname AND p.tablename=r.relname),'[]'::jsonb)) item FROM rel r
), en AS (
 SELECT n.nspname,t.typname,jsonb_build_object('schema_name',n.nspname,'type_name',t.typname,
 'values',jsonb_agg(e.enumlabel ORDER BY e.enumsortorder)) item
 FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace
 JOIN pg_catalog.pg_enum e ON e.enumtypid=t.oid WHERE n.nspname IN ({names})
 GROUP BY n.nspname,t.typname
)
SELECT jsonb_build_object('tables',COALESCE((SELECT jsonb_agg(item ORDER BY nspname,relname) FROM tab),'[]'::jsonb),
 'enums',COALESCE((SELECT jsonb_agg(item ORDER BY nspname,typname) FROM en),'[]'::jsonb)) LIMIT 1;'''


EXTENDED_SQL = '''SELECT jsonb_build_object(
 'functions',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'name',p.proname,
 'identityArguments',pg_catalog.pg_get_function_identity_arguments(p.oid),
 'owner',pg_catalog.pg_get_userbyid(p.proowner),'securityDefiner',p.prosecdef,
 'config',p.proconfig,'acl',p.proacl::text,'definition',pg_catalog.pg_get_functiondef(p.oid)) ORDER BY n.nspname,p.proname,p.oid)
 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname LIKE 'circles_%' AND p.prokind='f'),
 'relations',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'name',c.relname,
 'kind',c.relkind,'owner',pg_catalog.pg_get_userbyid(c.relowner),'acl',c.relacl::text) ORDER BY n.nspname,c.relname)
 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname LIKE 'circles_%' AND c.relkind IN ('r','p','S','v')),
 'columnPrivileges',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'table',c.relname,
 'column',a.attname,'acl',a.attacl::text) ORDER BY n.nspname,c.relname,a.attnum)
 FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class c ON c.oid=a.attrelid
 JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname LIKE 'circles_%' AND a.attnum>0 AND NOT a.attisdropped AND a.attacl IS NOT NULL),
 'triggers',(SELECT jsonb_agg(jsonb_build_object('schema',n.nspname,'table',c.relname,'name',t.tgname,
 'enabled',t.tgenabled,'definition',pg_catalog.pg_get_triggerdef(t.oid)) ORDER BY n.nspname,c.relname,t.tgname)
 FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
 JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname LIKE 'circles_%' AND NOT t.tgisinternal),
 'roles',(SELECT jsonb_agg(jsonb_build_object('name',rolname,'login',rolcanlogin,'superuser',rolsuper,
 'createRole',rolcreaterole,'inherit',rolinherit,'bypassRls',rolbypassrls,'config',rolconfig) ORDER BY rolname)
 FROM pg_catalog.pg_roles WHERE rolname LIKE 'circles_%'),
 'memberships',(SELECT jsonb_agg(jsonb_build_object('role',pg_catalog.pg_get_userbyid(roleid),
 'member',pg_catalog.pg_get_userbyid(member),'admin',admin_option,'inherit',inherit_option,'set',set_option)
 ORDER BY roleid,member) FROM pg_catalog.pg_auth_members
 WHERE roleid IN (SELECT oid FROM pg_catalog.pg_roles WHERE rolname LIKE 'circles_%'))
) LIMIT 1;'''


def fixture_bytes(source, admin):
    parts = [b'-- OFFLINE SYNTHETIC SOURCE COHORT; NOT A PRODUCTION MIGRATION.\n',
             b'-- See circles-source-b22afaf8-provenance.json for unsupported external boundaries.\n',
             PRELUDE.encode()]
    for path in ORDER:
        parts += [f'\n-- BEGIN UNMODIFIED b22 SOURCE {path} sha256={digest(source[path])}\n'.encode(),
                  source[path], f'\n-- END UNMODIFIED SOURCE {path}\n'.encode()]
        if path.endswith('0013_circles_ops_moderation_health.sql'):
            for external in ADMIN_INPUTS:
                parts += [f'\n-- BEGIN EXACT ADMIN PREREQUISITE {external} sha256={digest(admin[external])}\n'.encode(),
                          admin[external], f'\n-- END ADMIN PREREQUISITE {external}\n'.encode()]
    return b''.join(parts)


class Rehearsal:
    def __init__(self, output, inject_failure=None):
        self.output = validate_path(str(output), 'Evidence output')
        self.inject_failure = inject_failure
        self.env = clean_environment()
        self.deadline = time.monotonic() + 600
        self.clusters = {}
        self.steps = []
        self.log = None

    def run(self, label, args, timeout=40, capture=False, expected=None, cleanup=False):
        remaining = self.deadline-time.monotonic()
        if remaining <= 0 and not cleanup:
            raise TimeoutError('Finite 600-second rehearsal deadline exceeded')
        print(f'STEP {label}', flush=True)
        self.log.write(f'\nSTEP {label}\n'); self.log.flush()
        child = subprocess.Popen(args, env=self.env, cwd=ROOT,
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
        chunks = []
        size = 0
        budget = timeout if cleanup else min(remaining, timeout)
        command_deadline = time.monotonic() + budget
        try:
            with selectors.DefaultSelector() as selector:
                selector.register(child.stdout, selectors.EVENT_READ)
                while selector.get_map():
                    left = command_deadline - time.monotonic()
                    if left <= 0:
                        raise TimeoutError(f'{label}: command timeout')
                    for key, _ in selector.select(min(left, 0.5)):
                        chunk = os.read(key.fileobj.fileno(), 65536)
                        if not chunk:
                            selector.unregister(key.fileobj)
                            continue
                        size += len(chunk)
                        if size > 4_000_000:
                            raise RuntimeError(f'{label}: bounded output exceeded')
                        chunks.append(chunk)
            child.wait(timeout=max(0.01, command_deadline-time.monotonic()))
        except BaseException:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGKILL); child.wait(timeout=10)
            self.steps.append({'name': label, 'exitCode': child.returncode, 'boundedFailure': True})
            raise
        finally:
            child.stdout.close()
        output = b''.join(chunks).decode('utf-8', errors='replace')
        self.log.write(output); self.log.flush()
        self.steps.append({'name': label, 'exitCode': child.returncode})
        if expected:
            if child.returncode == 0 or expected not in output:
                raise RuntimeError(f'{label}: expected exact unsupported boundary not observed')
        elif child.returncode:
            raise RuntimeError(f'{label} failed (exit {child.returncode}); see rehearsal.log')
        return output.strip() if capture else None

    def sql(self, name, label, *, query=None, file=None, expected=None, user='postgres'):
        args = [str(BIN/'psql'), '-X', '-w', '-q', '-h', str(self.clusters[name]['path']),
                '-p', '55561', '-U', user, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1']
        if query is not None:
            args += ['-t', '-A', '-c', query]
        else:
            args += ['-f', str(file)]
        return self.run(label, args, capture=query is not None, expected=expected)

    def start(self, name):
        path = Path(tempfile.mkdtemp(prefix=f'circles-schema-b22-{name}.', dir='/tmp'))
        os.chmod(path, 0o700)
        (path/'.schema-owned').write_text(str(os.getpid())+'\n')
        self.clusters[name] = {'path': path, 'started': False}
        self.run(f'{name}-initdb', [str(BIN/'initdb'), '-D', str(path/'data'), '-U', 'fixture_superuser',
                                  '--auth-local=trust', '--auth-host=reject', '--no-locale', '--encoding=UTF8'])
        self.run(f'{name}-start', [str(BIN/'pg_ctl'), '-D', str(path/'data'), '-w', '-t', '15',
                                 '-l', str(self.output/f'{name}-postgres.log'), '-o',
                                 f'-k {path} -p 55561 -c listen_addresses= -c unix_socket_permissions=0700', 'start'])
        self.clusters[name]['started'] = True
        self.sql(name, f'{name}-synthetic-owner', user='fixture_superuser', query=
                 'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEDB CREATEROLE BYPASSRLS; ALTER DATABASE postgres OWNER TO postgres;')
        facts = self.sql(name, f'{name}-identity', user='fixture_superuser', query="SELECT current_setting('data_directory'),current_setting('listen_addresses'),current_setting('server_version'),session_user,current_database() LIMIT 1;")
        if facts != f'{path}/data||17.11|fixture_superuser|postgres':
            raise RuntimeError('Fresh owned PG17.11 identity mismatch')
        if self.inject_failure == f'{name}-start':
            raise RuntimeError('Injected finite rehearsal failure after owned start')

    def cleanup(self):
        results, errors = {}, []
        for name, record in self.clusters.items():
            path = record['path']
            try:
                if (path.is_symlink() or path.resolve() != path or path.parent != Path('/tmp')
                    or not re.fullmatch(f'circles-schema-b22-{name}\\.[A-Za-z0-9_-]+', path.name)
                    or (path/'.schema-owned').read_text() != str(os.getpid())+'\n'):
                    raise RuntimeError('Owned cluster path/marker mismatch; retained fixture')
                stop_failed = False
                try:
                    self.run(f'{name}-cleanup-stop', [str(BIN/'pg_ctl'), '-D', str(path/'data'),
                             '-w', '-t', '10', '-m', 'immediate', 'stop'], timeout=15, cleanup=True)
                except (RuntimeError, TimeoutError):
                    stop_failed = True
                status = subprocess.run([str(BIN/'pg_ctl'), '-D', str(path/'data'), 'status'],
                                        env=self.env, stdout=self.log, stderr=self.log, timeout=10).returncode
                if not (status == 3 or (status == 4 and not (path/'data').exists())):
                    raise RuntimeError('Stop could not be proven; retained owned fixture')
                shutil.rmtree(path)
                if path.exists():
                    raise RuntimeError('Owned removal failed')
                results[name] = {'stopped': True, 'removed': True, 'status': status, 'stopFailed': stop_failed}
                if stop_failed and record['started']:
                    raise RuntimeError('Owned stop failed despite later stopped proof')
                print(f'CLEANUP {name}: stopped and removed', flush=True)
            except Exception as error:
                results[name] = {'removed': not path.exists(), 'error': str(error)}
                errors.append(str(error))
        return results, errors

    def execute(self, generate=False):
        if os.geteuid() == 0:
            raise ValueError('Unprivileged OS user required')
        if self.output.exists() or self.output == ROOT or ROOT in self.output.parents or self.output in ROOT.parents:
            raise ValueError('Output must be a NEW directory outside the repository')
        source, admin = inventory()
        for program in ('postgres', 'initdb', 'pg_ctl', 'psql'):
            result = subprocess.run([str(BIN/program), '--version'], env=self.env,
                                    capture_output=True, check=True, timeout=10).stdout.decode().strip()
            if result != f'{program} (PostgreSQL) 17.11':
                raise ValueError('Only supplied PostgreSQL17.11 binaries are allowed')
        self.output.mkdir(mode=0o700, parents=True)
        self.log = (self.output/'rehearsal.log').open('w')
        result = {'sourceCommit': COMMIT, 'sourceTree': TREE, 'success': False, 'steps': self.steps}
        error = None
        try:
            (self.output/'source-files').mkdir()
            for index, (path, data) in enumerate(source.items()):
                (self.output/'source-files'/f'{index:02}-{Path(path).name}').write_bytes(data)
            fixture = fixture_bytes(source, admin)
            (self.output/'assembled-fixture.sql').write_bytes(fixture)
            self.start('source')
            prelude = self.output/'platform-seams.sql'; prelude.write_text(PRELUDE)
            self.sql('source', 'explicit-inert-platform-seams', file=prelude)
            for path in ORDER:
                file = self.output/'apply-source.sql'
                file.write_bytes(APPROVAL.encode()+source[path])
                self.sql('source', path, file=file)
                if path.endswith('0013_circles_ops_moderation_health.sql'):
                    for external in ADMIN_INPUTS:
                        file.write_bytes(admin[external])
                        self.sql('source', f'admin-prerequisite:{external}', file=file)
            if self.inject_failure == 'source-installed':
                raise RuntimeError('Injected finite rehearsal failure after source SQL')
            catalog = json.loads(self.sql('source', 'source-catalog', query=capture_sql()))
            catalog = {'schema': 'circles_app', 'capturedAt': 'source-b22afaf8-actual-sql-local-cohort-v1',
                       'metadataOnly': True, **catalog}
            all_catalog = json.loads(self.sql('source', 'private-source-catalog', query=capture_sql(SCHEMAS)))
            extended = json.loads(self.sql('source', 'private-source-authority', query=EXTENDED_SQL))
            (self.output/'catalog.json').write_bytes(catalog_bytes(catalog))
            (self.output/'private-catalog.json').write_bytes(json_bytes(all_catalog))
            (self.output/'authority.json').write_bytes(json_bytes(extended))
            # Explicit unchanged failures, never synthetic legacy tables or SQL stripping.
            boundaries = []
            for path, expected in UNSUPPORTED.items():
                file.write_bytes(APPROVAL.encode()+source[path])
                self.sql('source', f'unsupported:{path}', file=file, expected=expected)
                after = json.loads(self.sql('source', 'unsupported-transaction-rollback', query=capture_sql()))
                if after != {k: catalog[k] for k in ('tables', 'enums')}:
                    raise RuntimeError('Unsupported migration did not rollback source catalog exactly')
                private_after = json.loads(self.sql('source', 'unsupported-private-rollback', query=capture_sql(SCHEMAS)))
                authority_after = json.loads(self.sql('source', 'unsupported-authority-rollback', query=EXTENDED_SQL))
                if private_after != all_catalog or authority_after != extended:
                    raise RuntimeError('Unsupported migration changed private schema or authority metadata')
                boundaries.append({'path': path, 'sha256': digest(source[path]), 'refusal': expected,
                                   'catalogRollbackVerified': True})
            self.start('replay')
            self.sql('replay', 'generated-fixture-replay', file=self.output/'assembled-fixture.sql')
            replay = json.loads(self.sql('replay', 'replay-catalog', query=capture_sql()))
            if replay != {k: catalog[k] for k in ('tables', 'enums')}:
                raise RuntimeError('Generated fixture does not reproduce exact source metadata')
            authority_replay = json.loads(self.sql('replay', 'replay-authority', query=EXTENDED_SQL))
            if authority_replay != extended:
                raise RuntimeError('Fixture authority metadata differs from executed source')
            counts = {'tables': len(catalog['tables']), 'columns': sum(len(t['columns']) for t in catalog['tables']),
                      'enums': len(catalog['enums']), 'constraints': sum(len(t['constraints']) for t in catalog['tables']),
                      'indexes': sum(len(t['indexes']) for t in catalog['tables']),
                      'policies': sum(len(t['policies']) for t in catalog['tables']),
                      'rls': sum(t['rls_enabled'] for t in catalog['tables']),
                      'forcedRls': sum(t['rls_forced'] for t in catalog['tables'])}
            manifest = {'format': 'circles-source-b22afaf8-local-cohort-v1', 'sourceCommit': COMMIT, 'sourceTree': TREE,
                        'fullExternalPlatformEquivalent': False, 'catalogCounts': counts,
                        'capturedAt': catalog['capturedAt'], 'catalogSha256': digest(catalog_bytes(catalog)),
                        'fixtureSha256': digest(fixture), 'syntheticPreludeSha256': digest(PRELUDE.encode()),
                        'executionOrder': [{'sequence': i+1, 'path': p, 'sha256': digest(source[p]),
                                            'source': 'git-object-b22afaf8'} for i,p in enumerate(ORDER)],
                        'adminPrerequisites': [{'after': 'operations/migrations/0013_circles_ops_moderation_health.sql',
                                               'path': p, 'sha256': digest(admin[p])} for p in ADMIN_INPUTS],
                        'unsupportedBoundaries': boundaries,
                        'syntheticSeams': ['NOLOGIN API platform roles', 'exact existing synthetic minimal Supabase Auth fixture',
                                           'inert cron.job baseline 1-7 and catalog-only cron.schedule, never executed jobs',
                                           'local owner-approval/cron.timezone GUCs'],
                        'dataReadAllowlistExpanded': False, 'nativeOrDeploymentEvidence': False}
            (self.output/'provenance.json').write_bytes(json_bytes(manifest))
            if generate:
                (ROOT/GENERATED).write_bytes(catalog_bytes(catalog))
                (ROOT/FIXTURE).write_bytes(fixture)
                (ROOT/PROVENANCE).write_bytes(json_bytes(manifest))
            else:
                for relative, expected in ((GENERATED,catalog_bytes(catalog)), (FIXTURE,fixture), (PROVENANCE,json_bytes(manifest))):
                    if (ROOT/relative).read_bytes() != expected:
                        raise RuntimeError(f'Owned generated artifact differs: {relative}')
            result.update(success=True, counts=counts, unsupportedBoundaries=boundaries,
                          fixtureReplayExact=True, authorityReplayExact=True)
        except Exception as caught:
            error = str(caught)
            result['error'] = error
        finally:
            cleanup, errors = self.cleanup()
            result['cleanup'] = cleanup
            result['cleanupErrors'] = errors
            if errors:
                result['success'] = False
            (self.output/'results.json').write_bytes(json_bytes(result))
            self.log.close()
        if error or result['cleanupErrors']:
            raise RuntimeError(error or '; '.join(result['cleanupErrors']))
        print('PASS actual SQL + exact fixture replay; unsupported external boundaries remain explicit', flush=True)
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, help='NEW absolute evidence directory outside repo')
    parser.add_argument('--generate', action='store_true', help='Write only the three owned new fixture/catalog/provenance artifacts')
    parser.add_argument('--inject-failure', choices=('source-start','source-installed','replay-start'), help='Finite cleanup drill only')
    args = parser.parse_args()
    try:
        Rehearsal(args.output, args.inject_failure).execute(args.generate)
    except (ValueError, RuntimeError, OSError, subprocess.SubprocessError) as error:
        print(f'FAIL: {error}', flush=True)
        return 1
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
