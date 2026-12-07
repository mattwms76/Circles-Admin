#!/usr/bin/env python3
# Author: Grok
"""Synthetic PostgreSQL 17 only. No DSN, provider, production or existing cluster inputs."""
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

ROOT = Path(__file__).resolve().parent.parent
# Exact baseline source pins are fixture review guards, NOT live installation approval.
ARTIFACTS = {
    'integration/circles-admin-security-install.sql': '78bb368e9982ea408abd7e7410f26ec7d12353afacb5219585ff70b718d76f6a',
    'integration/prepared-security-20261027/004_native_application_binding.sql': '8ceed766315fdd281239c2953751e158d304dce6e02fa96643eb96523e863793',
    'integration/prepared-removal-hold-20261203/001_native_removal_hold.sql': 'db60a56f839a97c4ecccc22f1318f720260703c3d6f15c620d98c34d6fab4c25',
    'integration/prepared-removal-hold-20261203/002_rollback_native_removal_hold.sql': '1ab4d91811a17c6f4a2bbdee164ec7bdb46bfc5e1eb85432142db9abd3d04896',
}
PORT = '55439'  # No TCP; private socket directory prevents collisions with other drills.


def clean_environment(home, bin_path):
    return {
        'HOME': str(home), 'PATH': os.environ.get('PATH', '/usr/bin:/bin'),
        'LANG': 'C.UTF-8', 'CI': 'true', 'POSTGRES_BIN': str(bin_path),
        'PGPASSFILE': '/dev/null', 'PGSERVICEFILE': '/dev/null',
        'PGOPTIONS': '-c statement_timeout=30000 -c lock_timeout=2000',
        'CIRCLES_ADMIN_APP_ID': 'circles-admin-rehearsal',
        'VITE_APP_ID': 'circles-admin-rehearsal',
        'REHEARSE_APP_BOUND_NATIVE': '1',
    }


def verify_artifacts(root=ROOT):
    for relative, digest in ARTIFACTS.items():
        path = root / relative
        if path.is_symlink() or hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError(f'Exact source artifact changed: {relative}; fresh review required')


def validate_path(value, label):
    if re.search(r'://|[\r\n\x00]', value) or not Path(value).is_absolute():
        raise ValueError(f'{label} must be an absolute local path, never a DSN/URL')
    path = Path(value)
    if path.resolve() != path:
        raise ValueError(f'{label} must not contain symlinks or traversal')
    return path


class Rehearsal:
    def __init__(self, bin_path, output):
        self.bin = bin_path
        self.output = output
        self.cluster = None
        self.log = None
        self.env = None
        self.steps = []
        self.deadline = time.monotonic() + 600

    def run(self, label, args, timeout=90, capture=False):
        remaining = self.deadline - time.monotonic()
        if remaining <= 0:
            raise TimeoutError('Finite rehearsal deadline exceeded')
        self.log.write(f'\nSTEP {label}\n')
        self.log.flush()
        child = subprocess.Popen(args, cwd=ROOT, env=self.env,
                                 stdout=subprocess.PIPE if capture else self.log,
                                 stderr=self.log, text=True, start_new_session=True)
        try:
            stdout, _ = child.communicate(timeout=min(timeout, remaining))
        except subprocess.TimeoutExpired:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait(timeout=10)
            self.steps.append({'name': label, 'exit_code': 124})
            raise TimeoutError(f'{label} timed out') from None
        except BaseException:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait(timeout=10)
            raise
        self.steps.append({'name': label, 'exit_code': child.returncode})
        if child.returncode:
            raise RuntimeError(f'{label} failed (exit {child.returncode}); see rehearsal.log')
        return stdout.strip() if capture else None

    def sql(self, label, *args, user='postgres', capture=False):
        return self.run(label, [str(self.bin / 'psql'), '-X', '-w', '-h', str(self.cluster),
                               '-p', PORT, '-U', user, '-d', 'postgres',
                               '-v', 'ON_ERROR_STOP=1', '-q', *args], capture=capture)

    def cleanup(self):
        if self.cluster is None:
            return {'attempted': False, 'cluster_removed': True}
        # Attempt stop even after pg_ctl reports failed start: it may have started the server.
        args = [str(self.bin / 'pg_ctl'), '-D', str(self.cluster / 'data')]
        cleanup_env = self.env
        for mode in ('immediate',):
            try:
                subprocess.run([*args, '-w', '-t', '10', '-m', mode, 'stop'], env=cleanup_env,
                               stdout=self.log, stderr=self.log, timeout=15, check=False)
            except subprocess.TimeoutExpired:
                pass
        try:
            status = subprocess.run([*args, 'status'], env=cleanup_env, stdout=self.log,
                                    stderr=self.log, timeout=10, check=False).returncode
        except subprocess.TimeoutExpired:
            status = 0
        # Never delete a directory while its server may still run. Fail closed and retain evidence.
        # Exit 4 is an access/error status, not stopped proof for an existing data directory.
        # It is safe only when initialization never created that owned directory.
        stopped = status == 3 or (status == 4 and not (self.cluster / 'data').exists())
        if not stopped:
            raise RuntimeError(f'Cleanup could not prove PostgreSQL stopped; retained {self.cluster}')
        cluster = self.cluster
        shutil.rmtree(cluster)
        removed = not cluster.exists()
        if not removed:
            raise RuntimeError('Private cluster cleanup failed')
        print('CLEANUP cluster stopped and removed (including failed-start paths)', flush=True)
        return {'attempted': True, 'cluster_removed': removed, 'pg_ctl_status': status}

    def execute(self):
        if os.geteuid() == 0:
            raise ValueError('Run the private PostgreSQL fixture as an unprivileged OS user')
        verify_artifacts()
        if self.output.exists() or self.output == ROOT or ROOT in self.output.parents:
            raise ValueError('Evidence output must be a NEW private directory outside the repository')
        for program in ('postgres', 'initdb', 'pg_ctl', 'psql'):
            if not os.access(self.bin / program, os.X_OK):
                raise ValueError(f'Missing PostgreSQL 17 {program} at POSTGRES_BIN')
        self.env = clean_environment('/nonexistent', self.bin)
        version = subprocess.run([str(self.bin / 'postgres'), '--version'], env=self.env,
                                 capture_output=True, text=True, timeout=10, check=True).stdout.strip()
        if not re.fullmatch(r'postgres \(PostgreSQL\) 17\.\d+(?:\s.*)?', version):
            raise ValueError(f'PostgreSQL 17 required, got {version}')
        self.output.mkdir(mode=0o700, parents=True)
        result = {'version': version, 'artifacts': ARTIFACTS, 'steps': self.steps, 'passed': False}
        with (self.output / 'rehearsal.log').open('w') as self.log:
            try:
                self.cluster = Path(tempfile.mkdtemp(prefix='circles-admin-rehearsal.', dir='/tmp'))
                os.chmod(self.cluster, 0o700)
                home = self.cluster / 'home'
                home.mkdir(mode=0o700)
                self.env = clean_environment(home, self.bin)
                self.env['REHEARSAL_SOCKET'] = str(self.cluster)
                self.env['REHEARSAL_OWNER_PID'] = str(os.getpid())
                (self.cluster / '.removal-hold-owned').write_text(str(os.getpid()) + '\n')
                self.run('initdb', [str(self.bin / 'initdb'), '-D', str(self.cluster / 'data'),
                                   '-U', 'fixture_superuser', '--auth-local=trust',
                                   '--auth-host=reject', '--no-locale', '--encoding=UTF8'], timeout=30)
                self.run('start', [str(self.bin / 'pg_ctl'), '-D', str(self.cluster / 'data'),
                                  '-l', str(self.output / 'postgres.log'), '-w', '-t', '15',
                                  '-o', f"-k {self.cluster} -p {PORT} -c listen_addresses= -c unix_socket_permissions=0700", 'start'], timeout=30)
                facts = self.sql('private-server-identity', '-t', '-A', '-F', '|', '-c',
                                 "SELECT current_setting('data_directory'),current_setting('listen_addresses'),current_setting('server_version_num'),session_user;",
                                 user='fixture_superuser', capture=True)
                fields = facts.split('|')
                if len(fields) != 4 or fields[0] != str(self.cluster / 'data') or fields[1] or not 170000 <= int(fields[2]) < 180000 or fields[3] != 'fixture_superuser':
                    raise RuntimeError('Not the fresh private PostgreSQL17 fixture')
                self.sql('owner-shaped-bootstrap', '-c',
                         'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;', user='fixture_superuser')
                for relative in ('fixtures/circles-current-schema.sql', 'fixtures/supabase-auth.sql',
                                 'integration/circles-admin-security-install.sql',
                                 'integration/prepared-security-20261027/004_native_application_binding.sql'):
                    self.sql(relative, '-f', str(ROOT / relative))
                self.run('current-source-child-index-alignment', ['pnpm', 'exec', 'tsx', 'scripts/rehearse-source-mobile-child-index-stage.ts'], timeout=90)
                self.run('current-service-and-exact-install-rollback', ['pnpm', 'exec', 'tsx', 'scripts/rehearse-removal-hold.ts'], timeout=300)
                verify_artifacts()
                result['passed'] = True
            finally:
                try:
                    result['cleanup'] = self.cleanup()
                except Exception as error:
                    result['passed'] = False
                    result['cleanup_error'] = str(error)
                    raise
                finally:
                    (self.output / 'results.json').write_text(json.dumps(result, indent=2) + '\n')
        print(f'Removal-hold PostgreSQL17 behavioral evidence: {self.output}', flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--postgres-bin', default=os.environ.get('POSTGRES_BIN', '/usr/lib/postgresql/17/bin'))
    parser.add_argument('--output', help='New private evidence directory outside the repository')
    args = parser.parse_args()
    bin_path = validate_path(args.postgres_bin, 'POSTGRES_BIN')
    output = validate_path(args.output, 'Output') if args.output else Path('/tmp') / f'circles-removal-hold-evidence-{os.getpid()}-{time.time_ns()}'
    Rehearsal(bin_path, output).execute()


if __name__ == '__main__':
    def interrupted(signum, _frame):
        raise InterruptedError(f'Rehearsal interrupted ({signum}); cleaning private cluster')
    signal.signal(signal.SIGTERM, interrupted)
    signal.signal(signal.SIGINT, interrupted)
    main()
