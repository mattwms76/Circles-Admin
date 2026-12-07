#!/usr/bin/env python3
# Author: Grok
"""Finite local fake tools only: never starts PostgreSQL, services or network work."""
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import time
import unittest

ROOT = Path(__file__).resolve().parent.parent
HELPER = ROOT / 'scripts/rehearsal-shell-cleanup.sh'
RUNNERS = (
    'rehearse-admin.sh', 'rehearse-runtime-boundary.sh',
    'rehearse-executor-sealing.sh', 'rehearse-review-handoffs.sh',
    'rehearse-admin-audit.sh',
)

FAKE_TOOL = r'''#!/usr/bin/python3
import json, os, pathlib, signal, sys, time
name = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
bin_path = pathlib.Path(sys.argv[0]).parent
config = json.loads((bin_path / 'config.json').read_text())
with (bin_path / 'calls.jsonl').open('a') as stream:
    stream.write(json.dumps({'program': name, 'args': args}) + '\n')
if name == 'postgres':
    print('postgres (PostgreSQL) 17.11')
    sys.exit(0)
if name == 'initdb':
    data = pathlib.Path(args[args.index('-D') + 1])
    if config.get('create_data', True):
        data.mkdir()
        (data / 'PG_VERSION').write_text('17\n')
    sys.exit(config.get('init_exit', 0))
if name == 'pg_ctl':
    mode = args[-1]
    if mode == 'start':
        pathlib.Path(args[args.index('-l') + 1]).write_text('fake server log evidence\n')
    if config.get(mode + '_ignore_term', False):
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
    time.sleep(config.get(mode + '_delay', 0))  # Always finite, even without timeout.
    if config.get(mode + '_signal'):
        os.kill(os.getppid(), getattr(signal, 'SIG' + config[mode + '_signal']))
    sys.exit(config.get(mode + '_exit', 3 if mode == 'status' else 0))
if name == 'psql':
    sys.exit(config.get('psql_exit', 0))
if name == 'pnpm':
    sys.exit(0)
sys.exit(99)
'''

# Real GNU timeout exercises actual TERM/KILL behavior, but only its cleanup
# deadlines are shortened. Fake executables are themselves finite (<= 1 second).
FAKE_TIMEOUT = r'''#!/usr/bin/python3
import json, os, pathlib, sys
args = sys.argv[1:]
bin_path = pathlib.Path(sys.argv[0]).parent
with (bin_path / 'calls.jsonl').open('a') as stream:
    stream.write(json.dumps({'program': 'timeout', 'args': args}) + '\n')
if args and args[0].startswith('--kill-after='):
    args[0] = '--kill-after=0.1s'
    args[1] = '0.1s'
os.execv('/usr/bin/timeout', ['/usr/bin/timeout', *args])
'''


class ShellCleanupTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='circles-shell-safety-')
        self.addCleanup(self.temporary.cleanup)
        self.workspace = Path(self.temporary.name)
        self.bin = self.workspace / 'bin'
        self.bin.mkdir()
        for name in ('postgres', 'initdb', 'pg_ctl', 'psql', 'pnpm'):
            file = self.bin / name
            file.write_text(FAKE_TOOL)
            file.chmod(0o700)
        file = self.bin / 'timeout'
        file.write_text(FAKE_TIMEOUT)
        file.chmod(0o700)
        self.environment = {
            'HOME': str(self.workspace), 'PATH': f'{self.bin}:/usr/bin:/bin',
            'LANG': 'C.UTF-8', 'CI': 'true', 'POSTGRES_BIN': str(self.bin),
            'PGPASSFILE': '/dev/null', 'PGSERVICEFILE': '/dev/null',
            'REHEARSE_APP_BOUND_NATIVE': '1', 'REHEARSE_ADMIN_ENHANCEMENTS': '1',
        }
        self.config()

    def config(self, **values):
        (self.bin / 'config.json').write_text(json.dumps(values))
        (self.bin / 'calls.jsonl').write_text('')

    def calls(self):
        return [json.loads(line) for line in (self.bin / 'calls.jsonl').read_text().splitlines()]

    def remember_fake_paths(self, output):
        # These are only paths created by this invocation's fake initdb/pg_ctl.
        # Test teardown may remove retained evidence after assertions: no actual
        # server can exist, and no wildcard/removal of another rehearsal is used.
        clusters = set()
        for call in self.calls():
            if call['program'] in ('initdb', 'pg_ctl') and '-D' in call['args']:
                data = Path(call['args'][call['args'].index('-D') + 1])
                clusters.add(data.parent)
        clusters.update(Path(path) for path in re.findall(r'CLUSTER=(/tmp/[^\s]+)', output))
        for path in clusters:
            self.addCleanup(shutil.rmtree, path, True)
        for path in re.findall(r'(/tmp/circles-admin-runtime-boundary-bundle\.[A-Za-z0-9]+\.sql)', output):
            self.addCleanup(Path(path).unlink, missing_ok=True)
        return clusters

    def run_shell(self, source=None, runner=None):
        command = ['/bin/bash', str(ROOT / 'scripts' / runner)] if runner else ['/bin/bash', '-c', source]
        started = time.monotonic()
        result = subprocess.run(command, cwd=ROOT, env=self.environment,
                                text=True, capture_output=True, timeout=8)
        self.assertLess(time.monotonic() - started, 8)
        output = result.stdout + result.stderr
        clusters = self.remember_fake_paths(output)
        return result, output, clusters

    def harness(self, tail='exit 0', create_data=True, attempted=True):
        return f'''set -euo pipefail
source "{HELPER}"
BIN="{self.bin}"
CLUSTER=""
rehearsal_install_cleanup_traps rehearsal_cleanup_cluster
CLUSTER="$(mktemp -d /tmp/circles-admin-rehearsal.XXXXXX)"
rehearsal_register_cluster
echo "CLUSTER=$CLUSTER"
{'mkdir "$CLUSTER/data"' if create_data else ':'}
printf 'keep server evidence\\n' > "$CLUSTER/server.log"
REHEARSAL_START_ATTEMPTED={1 if attempted else 0}
{tail}
'''

    def control_calls(self):
        return [call for call in self.calls() if call['program'] == 'pg_ctl']

    def assert_bounded_cleanup(self):
        calls = self.control_calls()
        modes = [call['args'][-1] for call in calls]
        self.assertIn('stop', modes)
        self.assertIn('status', modes)
        self.assertLess(modes.index('stop'), modes.index('status'))
        stop = next(call['args'] for call in calls if call['args'][-1] == 'stop')
        self.assertEqual(stop[stop.index('-t') + 1], '10')
        self.assertIn('-w', stop)
        timeouts = [call['args'] for call in self.calls() if call['program'] == 'timeout']
        self.assertTrue(any(args[:2] == ['--kill-after=5s', '15s'] and args[-1] == 'stop' for args in timeouts))
        self.assertTrue(any(args[:2] == ['--kill-after=5s', '10s'] and args[-1] == 'status' for args in timeouts))

    def assert_retained(self, clusters, output, status):
        self.assertEqual(len(clusters), 1)
        cluster = next(iter(clusters))
        self.assertTrue(cluster.is_dir())
        self.assertTrue((cluster / 'server.log').exists())
        log = (cluster / 'cleanup.log').read_text()
        self.assertIn(f'status_exit={status}', log)
        self.assertIn('retained', output)

    def test_status_3_proves_stopped_and_removes_owned_cluster(self):
        result, output, clusters = self.run_shell(self.harness())
        self.assertEqual(result.returncode, 0, output)
        self.assertTrue(clusters)
        self.assertTrue(all(not cluster.exists() for cluster in clusters))
        self.assert_bounded_cleanup()

    def test_failed_stop_with_independent_status_3_is_safe_to_remove(self):
        self.config(stop_exit=18, status_exit=3)
        result, output, clusters = self.run_shell(self.harness())
        self.assertEqual(result.returncode, 0, output)
        self.assertIn('stop=18 status=3', output)
        self.assertTrue(all(not cluster.exists() for cluster in clusters))
        self.assert_bounded_cleanup()

    def test_failed_stop_and_uncertain_status_force_failure_and_retain_logs(self):
        self.config(stop_exit=18, status_exit=0)
        result, output, clusters = self.run_shell(self.harness())
        self.assertEqual(result.returncode, 1, output)
        self.assert_retained(clusters, output, 0)
        self.assert_bounded_cleanup()

    def test_non_stopped_statuses_including_4_and_tool_errors_never_remove(self):
        for status in (1, 4, 124, 126, 127):
            with self.subTest(status=status):
                self.config(status_exit=status)
                result, output, clusters = self.run_shell(self.harness())
                self.assertEqual(result.returncode, 1, output)
                self.assert_retained(clusters, output, status)

    def test_earlier_failure_is_not_replaced_by_cleanup_failure(self):
        self.config(stop_exit=18, status_exit=4)
        result, output, clusters = self.run_shell(self.harness('exit 37'))
        self.assertEqual(result.returncode, 37, output)
        self.assert_retained(clusters, output, 4)

    def test_stop_timeout_still_checks_status_and_safe_stop_can_remove(self):
        self.config(stop_delay=0.8, status_exit=3)
        result, output, clusters = self.run_shell(self.harness())
        self.assertEqual(result.returncode, 0, output)
        self.assertIn('stop=124 status=3', output)
        self.assertTrue(all(not cluster.exists() for cluster in clusters))
        self.assert_bounded_cleanup()

    def test_term_ignoring_stop_is_killed_then_uncertainty_retains(self):
        self.config(stop_delay=0.8, stop_ignore_term=True, status_exit=0)
        result, output, clusters = self.run_shell(self.harness())
        self.assertEqual(result.returncode, 1, output)
        self.assert_retained(clusters, output, 0)
        self.assertIn('stop_exit=137', (next(iter(clusters)) / 'cleanup.log').read_text())
        self.assert_bounded_cleanup()

    def test_status_timeout_cannot_be_misread_as_stopped(self):
        self.config(status_delay=0.8)
        result, output, clusters = self.run_shell(self.harness())
        self.assertEqual(result.returncode, 1, output)
        self.assert_retained(clusters, output, 124)
        self.assert_bounded_cleanup()

    def test_int_term_preserve_signal_exit_and_attempt_cleanup_once(self):
        for signal_name, code in (('INT', 130), ('TERM', 143)):
            for status in (3, 0):
                with self.subTest(signal=signal_name, status=status):
                    self.config(status_exit=status)
                    result, output, clusters = self.run_shell(self.harness(f'kill -{signal_name} "$$"'))
                    self.assertEqual(result.returncode, code, output)
                    self.assertEqual([call['args'][-1] for call in self.control_calls()], ['stop', 'status'])
                    if status == 3:
                        self.assertTrue(all(not cluster.exists() for cluster in clusters))
                    else:
                        self.assert_retained(clusters, output, 0)

    def test_second_signal_during_cleanup_does_not_interrupt_or_recurse(self):
        self.config(stop_signal='TERM', status_exit=3)
        result, output, clusters = self.run_shell(self.harness('kill -TERM "$$"'))
        self.assertEqual(result.returncode, 143, output)
        self.assertEqual([call['args'][-1] for call in self.control_calls()], ['stop', 'status'])
        self.assertTrue(all(not cluster.exists() for cluster in clusters))

    def test_between_cluster_failure_is_not_retried_by_exit_trap(self):
        self.config(status_exit=0)
        result, output, clusters = self.run_shell(self.harness('rehearsal_cleanup_cluster'))
        self.assertEqual(result.returncode, 1, output)
        self.assertEqual([call['args'][-1] for call in self.control_calls()], ['stop', 'status'])
        self.assert_retained(clusters, output, 0)

    def test_absent_data_status_4_is_safe_only_before_any_start_attempt(self):
        for attempted, code in ((False, 0), (True, 1)):
            with self.subTest(attempted=attempted):
                self.config(stop_exit=1, status_exit=4)
                result, output, clusters = self.run_shell(self.harness(create_data=False, attempted=attempted))
                self.assertEqual(result.returncode, code, output)
                if attempted:
                    self.assert_retained(clusters, output, 4)
                else:
                    self.assertIn('startup never attempted', output)
                    self.assertTrue(all(not cluster.exists() for cluster in clusters))
                self.assert_bounded_cleanup()

    def test_missing_marker_or_symlinked_data_never_invokes_tools_or_removes(self):
        for tail in ('rm "$CLUSTER/.shell-rehearsal-owned"',
                     f'rmdir "$CLUSTER/data"; ln -s "{self.workspace}" "$CLUSTER/data"',
                     'printf "different-owner\\n" > "$CLUSTER/.shell-rehearsal-owned"'):
            with self.subTest(tail=tail):
                self.config()
                result, output, clusters = self.run_shell(self.harness(tail))
                self.assertEqual(result.returncode, 1, output)
                self.assertEqual(self.control_calls(), [])
                self.assertTrue(all(cluster.exists() for cluster in clusters))
                self.assertIn('ownership uncertain', output)

    def test_all_five_actual_runners_clean_failed_start_and_preserve_error(self):
        for runner in RUNNERS:
            with self.subTest(runner=runner):
                self.config(start_exit=17, stop_exit=1, status_exit=3)
                result, output, clusters = self.run_shell(runner=runner)
                self.assertEqual(result.returncode, 17, output)
                self.assertTrue(clusters)
                self.assertTrue(all(not cluster.exists() for cluster in clusters))
                self.assertFalse(any(call['program'] == 'psql' for call in self.calls()))
                self.assert_bounded_cleanup()

    def test_all_five_actual_runners_retain_failed_stop_after_failed_start(self):
        for runner in RUNNERS:
            with self.subTest(runner=runner):
                self.config(start_exit=17, stop_exit=18, status_exit=0)
                result, output, clusters = self.run_shell(runner=runner)
                self.assertEqual(result.returncode, 17, output)
                self.assert_retained(clusters, output, 0)
                if runner == 'rehearse-runtime-boundary.sh':
                    match = re.search(r'retained runtime fixture bundle: (\S+)', output)
                    self.assertIsNotNone(match)
                    self.assertTrue(Path(match.group(1)).exists())
                self.assert_bounded_cleanup()

    def test_all_five_actual_runners_clean_never_created_data_after_init_failure(self):
        for runner in RUNNERS:
            with self.subTest(runner=runner):
                self.config(init_exit=19, create_data=False, stop_exit=1, status_exit=4)
                result, output, clusters = self.run_shell(runner=runner)
                self.assertEqual(result.returncode, 19, output)
                self.assertIn('startup never attempted', output)
                self.assertTrue(all(not cluster.exists() for cluster in clusters))
                self.assertFalse(any(call['args'][-1] == 'start' for call in self.control_calls()))
                self.assert_bounded_cleanup()

    def test_all_five_actual_runners_retain_existing_data_status_4(self):
        for runner in RUNNERS:
            with self.subTest(runner=runner):
                self.config(start_exit=17, status_exit=4)
                result, output, clusters = self.run_shell(runner=runner)
                self.assertEqual(result.returncode, 17, output)
                self.assert_retained(clusters, output, 4)
                self.assert_bounded_cleanup()

    def test_actual_app_bound_runner_installs_exact_0009_after_0004_before_handoff(self):
        result, output, clusters = self.run_shell(runner='rehearse-admin.sh')
        self.assertEqual(result.returncode, 0, output)
        calls = self.calls()
        def installed(relative):
            return next(index for index, call in enumerate(calls)
                        if call['program'] == 'psql' and str(ROOT / relative) in call['args'])
        handoff = next(index for index, call in enumerate(calls)
                       if call['program'] == 'pnpm' and 'scripts/rehearse-review-handoffs.ts' in call['args'])
        self.assertLess(installed('integration/prepared-security-20261027/004_native_application_binding.sql'),
                        installed('drizzle/migrations/0004_admin_review_handoffs.sql'))
        self.assertLess(installed('drizzle/migrations/0004_admin_review_handoffs.sql'),
                        installed('drizzle/migrations/0009_admin_review_assignment.sql'))
        self.assertLess(installed('drizzle/migrations/0009_admin_review_assignment.sql'), handoff)
        self.assertLess(installed('drizzle/migrations/0009_admin_review_assignment.sql'),
                        installed('drizzle/migrations/0012_admin_source_identity_boundary.sql'))
        core = next(index for index, call in enumerate(calls)
                    if call['program'] == 'pnpm' and 'scripts/rehearse-admin.ts' in call['args'])
        self.assertLess(installed('drizzle/migrations/0012_admin_source_identity_boundary.sql'), core)
        self.assertTrue(all(not cluster.exists() for cluster in clusters))
        self.assert_bounded_cleanup()


if __name__ == '__main__':
    unittest.main()
