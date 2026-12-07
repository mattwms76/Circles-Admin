#!/usr/bin/env python3
# Author: Grok
"""Finite current-stack PostgreSQL17 backup acceptance. No DSN/existing-cluster input."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
PORTS = {'source': '55529', 'restore': '55530'}  # G29-only; private sockets, no TCP.
PROGRAMS = ('postgres', 'initdb', 'pg_ctl', 'psql', 'pg_dump', 'pg_dumpall', 'pg_restore')
INSTALL_ORDER = (
    'fixtures/circles-current-schema.sql',
    'fixtures/supabase-auth.sql',
    'integration/circles-admin-security-install.sql',
    'integration/prepared-security-20261027/004_native_application_binding.sql',
    'drizzle/migrations/0004_admin_review_handoffs.sql',
    'drizzle/migrations/0007_admin_session_retention.sql',
    'drizzle/migrations/0008_admin_shared_saved_views.sql',
    'drizzle/migrations/0009_admin_review_assignment.sql',
    'drizzle/migrations/0010_admin_step_up_windows.sql',
    'drizzle/migrations/0012_admin_source_identity_boundary.sql',
    'integration/circles-mobile-feature-reader.sql',
)
PINS = {
    'integration/circles-admin-security-install.sql': '78bb368e9982ea408abd7e7410f26ec7d12353afacb5219585ff70b718d76f6a',
    'integration/prepared-security-20261027/004_native_application_binding.sql': '8ceed766315fdd281239c2953751e158d304dce6e02fa96643eb96523e863793',
    'integration/prepared-removal-hold-20261203/001_native_removal_hold.sql': 'db60a56f839a97c4ecccc22f1318f720260703c3d6f15c620d98c34d6fab4c25',
}
SOURCES = (*INSTALL_ORDER, 'scripts/removal-hold-fixture.sql',
           'integration/prepared-removal-hold-20261203/001_native_removal_hold.sql',
           'shared/mobile-schema.generated.ts')


def validate_path(value, label):
    if not isinstance(value, str) or re.search(r'://|[\r\n\x00]', value):
        raise ValueError(f'{label} must be an absolute local path, never a DSN/URL')
    path = Path(value)
    if not path.is_absolute() or '..' in path.parts or path.resolve() != path:
        raise ValueError(f'{label} must be absolute without symlinks or traversal')
    return path


def clean_environment(home, bin_path, node_path=None):
    # No inherited HOME, PATH, NODE_OPTIONS, loaders, PG*, app/provider/signing values.
    paths = [str(node_path.parent)] if node_path else []
    return {
        'HOME': str(home), 'PATH': ':'.join([*paths, '/usr/local/bin', '/usr/bin', '/bin']),
        'LANG': 'C.UTF-8', 'TZ': 'UTC', 'CI': 'true', 'POSTGRES_BIN': str(bin_path),
        'PGPASSFILE': '/dev/null', 'PGSERVICEFILE': '/dev/null',
        'PGOPTIONS': '-c statement_timeout=30000 -c lock_timeout=2000',
        'CIRCLES_ADMIN_APP_ID': 'circles-admin-rehearsal',
        'VITE_APP_ID': 'circles-admin-rehearsal', 'REHEARSE_APP_BOUND_NATIVE': '1',
    }


def verify_artifacts(root=ROOT):
    manifest = {}
    for relative in SOURCES:
        path = root / relative
        if path.is_symlink() or not path.is_file():
            raise ValueError(f'Local source artifact unavailable: {relative}')
        manifest[relative] = hashlib.sha256(path.read_bytes()).hexdigest()
    for relative, digest in PINS.items():
        if manifest[relative] != digest:
            raise ValueError(f'Exact source artifact changed: {relative}; fresh review required')
    return manifest


def roles_for_restore(role_bytes):
    marker = 'CREATE ROLE fixture_superuser;\n'
    if len(role_bytes) > 1_000_000 or role_bytes.count(marker) != 1:
        raise RuntimeError('Unexpected PG17 role dump framing; manual review required')
    return role_bytes.replace(marker, '-- Existing fresh initdb fixture_superuser\n', 1)


class Rehearsal:
    def __init__(self, bin_path, output):
        # Validate also for direct callers/tests, not just argparse.
        self.bin = validate_path(str(bin_path), 'PostgreSQL bin')
        self.output = validate_path(str(output), 'Output')
        self.clusters = {}
        self.env = None
        self.node = None
        self.log = None
        self.steps = []
        self.deadline = time.monotonic() + 600

    def run(self, label, args, timeout=90, capture=False, cleanup=False):
        remaining = self.deadline - time.monotonic()
        if not cleanup and remaining <= 0:
            raise TimeoutError('Finite rehearsal deadline exceeded')
        budget = timeout if cleanup else min(timeout, remaining)
        self.log.write(f'\nSTEP {label}\n')
        self.log.flush()
        print(f'STEP {label}', flush=True)
        child = subprocess.Popen(args, cwd=ROOT, env=self.env, text=True,
                                 stdout=subprocess.PIPE if capture else self.log,
                                 stderr=self.log, start_new_session=True)
        try:
            stdout, _ = child.communicate(timeout=budget)
        except BaseException as error:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait(timeout=10)
            if isinstance(error, subprocess.TimeoutExpired):
                self.steps.append({'name': label, 'exit_code': 124})
                raise TimeoutError(f'{label} timed out') from None
            raise
        self.steps.append({'name': label, 'exit_code': child.returncode})
        if child.returncode:
            raise RuntimeError(f'{label} failed (exit {child.returncode}); see rehearsal.log')
        return stdout.strip() if capture else None

    def connection(self, label, user, database='postgres'):
        return ['-h', str(self.clusters[label]), '-p', PORTS[label], '-U', user, '-d', database]

    def sql(self, label, step, *args, user='postgres', database='postgres', capture=False):
        return self.run(step, [str(self.bin / 'psql'), '-X', '-w',
                              *self.connection(label, user, database),
                              '-v', 'ON_ERROR_STOP=1', '-q', *args], capture=capture)

    def start(self, label, superuser):
        cluster = Path(tempfile.mkdtemp(prefix=f'circles-g29-{label}.', dir='/tmp'))
        self.clusters[label] = cluster  # Register before init/start, including failed-start paths.
        os.chmod(cluster, 0o700)
        (cluster / '.g29-owned').write_text(str(os.getpid()) + '\n')
        self.run(f'{label}-initdb', [str(self.bin / 'initdb'), '-D', str(cluster / 'data'),
                                   '-U', superuser, '--auth-local=trust', '--auth-host=reject',
                                   '--no-locale', '--encoding=UTF8'], timeout=30)
        self.run(f'{label}-start', [str(self.bin / 'pg_ctl'), '-D', str(cluster / 'data'),
                                  '-l', str(self.output / f'{label}-postgres.log'), '-w', '-t', '15',
                                  '-o', f'-k {cluster} -p {PORTS[label]} -c listen_addresses= -c unix_socket_permissions=0700',
                                  'start'], timeout=30)
        facts = self.sql(label, f'{label}-server-identity', '-t', '-A', '-F', '|', '-c',
                         "SELECT current_setting('data_directory'),current_setting('listen_addresses'),current_setting('server_version_num'),session_user LIMIT 1;",
                         user=superuser, capture=True).split('|')
        if (len(facts) != 4 or facts[0] != str(cluster / 'data') or facts[1]
                or not 170000 <= int(facts[2]) < 180000 or facts[3] != superuser):
            raise RuntimeError('Not the fresh private PostgreSQL17 fixture')

    def ts(self, label, phase, database='postgres', manifest='base'):
        self.env.update({
            'G29_SOCKET': str(self.clusters[label]), 'G29_PORT': PORTS[label],
            'G29_OWNER_PID': str(os.getpid()), 'G29_KIND': label,
            'G29_DATABASE': database, 'G29_PHASE': phase,
            'G29_SUPERUSER': 'fixture_superuser',
            'G29_EVIDENCE': str(self.output), 'G29_MANIFEST': manifest,
        })
        self.run(f'{label}-{phase}', [str(self.node), str(ROOT / 'node_modules/tsx/dist/cli.mjs'),
                                     'scripts/rehearse-current-backup.ts'], timeout=120)

    def cleanup(self):
        results = {}
        errors = []
        # Never wildcard kill/delete or inspect somebody else's fixture.
        for label, cluster in self.clusters.items():
            try:
                if (cluster.is_symlink() or cluster.resolve() != cluster
                        or cluster.parent != Path('/tmp')
                        or not re.fullmatch(f'circles-g29-{label}\\.[A-Za-z0-9_-]+', cluster.name)
                        or (cluster / '.g29-owned').read_text() != str(os.getpid()) + '\n'):
                    raise RuntimeError('Private cluster ownership marker/path failed; retained fixture')
                args = [str(self.bin / 'pg_ctl'), '-D', str(cluster / 'data')]
                stop_failed = False
                try:
                    self.run(f'{label}-cleanup-stop', [*args, '-w', '-t', '10', '-m', 'immediate', 'stop'],
                             timeout=15, cleanup=True)
                except (RuntimeError, TimeoutError):
                    stop_failed = True
                status = subprocess.run([*args, 'status'], env=self.env, stdout=self.log,
                                        stderr=self.log, timeout=10, check=False).returncode
                stopped = status == 3 or (status == 4 and not (cluster / 'data').exists())
                if not stopped:
                    raise RuntimeError(f'Cleanup could not prove PostgreSQL stopped; retained {cluster}')
                shutil.rmtree(cluster)
                if cluster.exists():
                    raise RuntimeError('Private cluster cleanup failed')
                results[label] = {'stopped': True, 'removed': True, 'status': status}
                # No-running status is authoritative after init/start failure; a stop
                # error after a successful start is still a failed cleanup acceptance.
                started = any(s['name'] == f'{label}-start' and s['exit_code'] == 0 for s in self.steps)
                if stop_failed and started:
                    raise RuntimeError('Cleanup stop failed despite later stopped proof')
                print(f'CLEANUP {label}: stopped and removed', flush=True)
            except Exception as error:
                errors.append(str(error))
                results[label] = {'removed': not cluster.exists(), 'error': str(error)}
        if errors:
            raise RuntimeError('; '.join(errors))
        return results

    def execute(self):
        if os.geteuid() == 0:
            raise ValueError('Run as an unprivileged OS user')
        if (self.output.exists() or self.output == ROOT or ROOT in self.output.parents
                or self.output in ROOT.parents):
            raise ValueError('Evidence output must be a NEW private directory outside the repository')
        artifacts = verify_artifacts()
        self.env = clean_environment('/nonexistent', self.bin)
        versions = {}
        for program in PROGRAMS:
            executable = self.bin / program
            if not executable.is_file() or not os.access(executable, os.X_OK):
                raise ValueError(f'Missing PostgreSQL17 {program}')
            version = subprocess.run([str(executable), '--version'], env=self.env,
                                     capture_output=True, text=True, timeout=10, check=True).stdout.strip()
            if not re.fullmatch(re.escape(program) + r' \(PostgreSQL\) 17\.\d+(?:\s.*)?', version):
                raise ValueError(f'PostgreSQL 17 required for {program}')
            versions[program] = version
        node = shutil.which('node')
        if not node or not (ROOT / 'node_modules/tsx/dist/cli.mjs').is_file():
            raise ValueError('Existing local Node/tsx dependencies required; no install is attempted')
        self.node = Path(node).resolve()
        self.output.mkdir(mode=0o700, parents=True)
        result = {'passed': False, 'versions': versions, 'artifacts': artifacts,
                  'install_order': INSTALL_ORDER, 'steps': self.steps,
                  'scope': 'Own fresh socket-only synthetic clusters; no provider or production acceptance',
                  'pending_state_policy': 'Exclude step_up_windows data; revoke all restored sessions before exposure',
                  'g11_gate': 'Current source schema and 004 restoration replay successors do not exist'}
        with (self.output / 'rehearsal.log').open('w') as self.log:
            try:
                self.env = clean_environment(self.output, self.bin, self.node)
                self.start('source', 'fixture_superuser')
                self.sql('source', 'source-owner-bootstrap', '-c',
                         'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;',
                         user='fixture_superuser')
                for relative in INSTALL_ORDER:
                    self.sql('source', relative, '-f', str(ROOT / relative))
                self.ts('source', 'prepare-base')
                roles = self.output / 'synthetic-roles.sql'
                self.run('dump-synthetic-role-ownership-and-memberships', [str(self.bin / 'pg_dumpall'), '-w',
                         '-h', str(self.clusters['source']), '-p', PORTS['source'], '-U', 'fixture_superuser',
                         '--roles-only', '--no-role-passwords', '--file', str(roles)])
                self.start('restore', 'fixture_superuser')
                # PG17's bootstrap superuser grantor is OID 10. Keep the same
                # initdb principal on both fresh clusters, retaining every GRANT
                # and ALTER byte. Only its already-existing CREATE is skipped in
                # a derived evidence copy; original generated dump is retained.
                roles_restore = self.output / 'synthetic-roles-restore.sql'
                roles_restore.write_text(roles_for_restore(roles.read_text()))
                self.sql('restore', 'restore-synthetic-roles', '-f', str(roles_restore), user='fixture_superuser')
                for mode in ('base', 'hold'):
                    if mode == 'hold':
                        self.sql('source', 'optional-source-backed-hold-fixture', '-f', str(ROOT / 'scripts/removal-hold-fixture.sql'))
                        self.sql('source', 'optional-exact-prepared-hold-install', '-c',
                                 "SET circles.dbpolicy_approval='DBPOLICY_OWNER_APPROVED_V1'", '-f',
                                 str(ROOT / 'integration/prepared-removal-hold-20261203/001_native_removal_hold.sql'))
                        self.ts('source', 'prepare-hold', manifest='hold')
                    archive = self.output / f'{mode}.dump'
                    self.run(f'dump-{mode}-with-ownership-acls', [str(self.bin / 'pg_dump'), '-w',
                             *self.connection('source', 'fixture_superuser'), '--format=custom',
                             '--exclude-table-data=circles_admin.step_up_windows', '--file', str(archive)])
                    database = f'g29_{mode}_restore'
                    self.sql('restore', f'create-{mode}-restore-target', '-c',
                             f'CREATE DATABASE {database} OWNER postgres TEMPLATE template0;', user='fixture_superuser')
                    self.run(f'restore-{mode}-single-transaction', [str(self.bin / 'pg_restore'), '-w',
                             *self.connection('restore', 'fixture_superuser', database),
                             '--exit-on-error', '--single-transaction', str(archive)], timeout=120)
                    self.ts('restore', f'verify-{mode}', database=database, manifest=mode)
                    result[f'{mode}_dump'] = {'bytes': archive.stat().st_size,
                        'sha256': hashlib.sha256(archive.read_bytes()).hexdigest()}
                if verify_artifacts() != artifacts:
                    raise RuntimeError('Source artifacts changed during the drill; exact-source review required')
                result['passed'] = True
            except BaseException as error:
                result['passed'] = False
                result['error_type'] = type(error).__name__
                result['error'] = str(error)
                raise
            finally:
                try:
                    # Allow cleanup to finish even when SIGTERM interrupted current work.
                    with ignore_cleanup_signals():
                        result['cleanup'] = self.cleanup()
                except Exception as error:
                    result['passed'] = False
                    result['cleanup_error'] = str(error)
                    raise
                finally:
                    (self.output / 'results.json').write_text(json.dumps(result, indent=2) + '\n')
        print(f'CURRENT_BACKUP_ACCEPTANCE passed: {self.output}', flush=True)


class ignore_cleanup_signals:
    def __enter__(self):
        self.previous = {sig: signal.signal(sig, signal.SIG_IGN) for sig in (signal.SIGINT, signal.SIGTERM)}

    def __exit__(self, *_args):
        for sig, handler in self.previous.items():
            signal.signal(sig, handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--postgres-bin', default=os.environ.get('POSTGRES_BIN', '/usr/lib/postgresql/17/bin'))
    parser.add_argument('--output', help='NEW private evidence directory outside repository')
    args = parser.parse_args()
    output = args.output or f'/tmp/circles-g29-evidence-{os.getpid()}-{time.time_ns()}'
    Rehearsal(Path(args.postgres_bin), Path(output)).execute()


if __name__ == '__main__':
    def interrupted(signum, _frame):
        raise InterruptedError(f'Rehearsal interrupted ({signum}); cleaning only owned fixtures')
    signal.signal(signal.SIGINT, interrupted)
    signal.signal(signal.SIGTERM, interrupted)
    main()
