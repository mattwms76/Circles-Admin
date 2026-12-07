#!/usr/bin/env python3
# Author: Grok
"""Focused runner safety tests; fake tools/owned temp paths, no credentials or DB."""
import importlib.util
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('current_backup_runner', Path(__file__).with_name('rehearse-current-backup.py'))
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)


class SafetyTests(unittest.TestCase):
    def setUp(self):
        # Fake init/start exits before Node is invoked. Do not require Node on
        # the test caller's stripped PATH just to exercise cleanup failures.
        lookup = patch.object(runner.shutil, 'which', return_value='/usr/bin/python3')
        lookup.start()
        self.addCleanup(lookup.stop)

    def fake_tools(self, directory, wrong=None, status=3, stop=0, initialize=True):
        directory.mkdir()
        source = '''#!/usr/bin/python3
import json, pathlib, sys
name=pathlib.Path(sys.argv[0]).name
args=sys.argv[1:]
with (pathlib.Path(sys.argv[0]).parent/'calls.jsonl').open('a') as log:
    import os
    log.write(json.dumps({'program':name,'args':args,'keys':sorted(os.environ)})+'\\n')
if '--version' in args:
    print(name+' (PostgreSQL) '+('16.15' if name==WRONG else '17.11'))
    sys.exit(0)
if name=='initdb':
    if INITIALIZE:
        data=pathlib.Path(args[args.index('-D')+1]); data.mkdir()
        (data/'PG_VERSION').write_text('17')
    sys.exit(0 if INITIALIZE else 1)
if name=='pg_ctl':
    if 'status' in args: sys.exit(STATUS)
    if 'stop' in args: sys.exit(STOP)
    if 'start' in args: sys.exit(1)
sys.exit(99)
'''.replace('WRONG', repr(wrong)).replace('INITIALIZE', str(initialize)).replace('STATUS', str(status)).replace('STOP', str(stop))
        for program in runner.PROGRAMS:
            executable = directory / program
            executable.write_text(source)
            executable.chmod(0o700)
        return directory

    def calls(self, directory):
        return [json.loads(line) for line in (directory / 'calls.jsonl').read_text().splitlines()]

    def test_environment_is_strict_allowlist(self):
        secrets = {'DATABASE_URL': 'unused', 'PGHOST': 'remote.invalid', 'PGPASSWORD': 'unused',
                   'PGSERVICE': 'live', 'NODE_OPTIONS': '--require=/bad', 'LD_PRELOAD': '/bad',
                   'BASH_ENV': '/bad', 'UNRELATED_CREDENTIAL': 'unused',
                   'CIRCLES_ADMIN_SESSION_SECRET': 'unused', 'SUPABASE_SECRET_KEY': 'unused',
                   'PATH': '/untrusted/bin'}
        with patch.dict(os.environ, secrets):
            env = runner.clean_environment('/private/home', Path('/local/pg17/bin'), Path('/trusted/node/bin/node'))
        for key in secrets:
            if key != 'PATH': self.assertNotIn(key, env)
        self.assertNotIn('/untrusted', env['PATH'])
        self.assertEqual(env['HOME'], '/private/home')
        self.assertEqual(env['PGPASSFILE'], '/dev/null')
        self.assertEqual(env['PGSERVICEFILE'], '/dev/null')
        self.assertIn('statement_timeout=30000', env['PGOPTIONS'])

    def test_path_rejects_dsn_relative_traversal_and_control_chars(self):
        for value in ('postgresql://remote.invalid/db', 'host=localhost dbname=live', 'relative/bin',
                      '/tmp/a/../b', '/tmp/name\nline', '/tmp/name\x00line'):
            with self.subTest(value=repr(value)), self.assertRaises(ValueError):
                runner.validate_path(value, 'test')

    def test_path_rejects_symlink_parents_and_leaf(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'real').mkdir()
            (root / 'link').symlink_to(root / 'real')
            for target in (root / 'link', root / 'link' / 'new'):
                with self.assertRaises(ValueError): runner.validate_path(str(target), 'test')

    def test_direct_constructor_rejects_unsafe_paths(self):
        with self.assertRaises(ValueError): runner.Rehearsal(Path('/tmp/a/../b'), Path('/tmp/new'))
        with self.assertRaises(ValueError): runner.Rehearsal(Path('/tmp/bin'), Path('relative'))

    def test_existing_output_is_never_overwritten(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / 'evidence'; output.mkdir()
            sentinel = output / 'keep'; sentinel.write_text('preserved')
            with self.assertRaisesRegex(ValueError, 'NEW private directory'):
                runner.Rehearsal(Path('/nonexistent'), output).execute()
            self.assertEqual(sentinel.read_text(), 'preserved')

    def test_repository_or_ancestor_output_is_refused(self):
        for output in (runner.ROOT, runner.ROOT / 'new-g29-test-output', runner.ROOT.parent):
            with self.assertRaisesRegex(ValueError, 'NEW private directory'):
                runner.Rehearsal(Path('/nonexistent'), output).execute()

    def test_wrong_major_including_dump_restore_tools_refuses_before_start(self):
        for program in runner.PROGRAMS:
            with self.subTest(program=program), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                binary = self.fake_tools(root / 'bin', wrong=program)
                output = root / 'evidence'
                with self.assertRaisesRegex(ValueError, 'PostgreSQL 17 required'):
                    runner.Rehearsal(binary, output).execute()
                self.assertFalse(output.exists())
                self.assertTrue(all('--version' in call['args'] for call in self.calls(binary)))

    def test_missing_dump_binary_refuses_before_cluster_start(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); binary = self.fake_tools(root / 'bin')
            (binary / 'pg_dump').unlink()
            with self.assertRaisesRegex(ValueError, 'Missing PostgreSQL17 pg_dump'):
                runner.Rehearsal(binary, root / 'evidence').execute()
            self.assertTrue(all('--version' in call['args'] for call in self.calls(binary)))

    def test_failed_start_still_stops_checks_status_and_removes_only_owned_cluster(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); binary = self.fake_tools(root / 'bin'); output = root / 'evidence'
            rehearsal = runner.Rehearsal(binary, output)
            with patch.dict(os.environ, {'PGHOST': 'do-not-use', 'PGPASSWORD': 'unused', 'NODE_OPTIONS': '--bad'}):
                with self.assertRaisesRegex(RuntimeError, 'source-start failed'): rehearsal.execute()
            self.assertFalse(rehearsal.clusters['source'].exists())
            result = json.loads((output / 'results.json').read_text())
            self.assertFalse(result['passed']); self.assertTrue(result['cleanup']['source']['removed'])
            calls = self.calls(binary)
            self.assertTrue(any('stop' in c['args'] for c in calls))
            self.assertTrue(any('status' in c['args'] for c in calls))
            self.assertFalse(any(c['program'] == 'psql' and '--version' not in c['args'] for c in calls))
            for call in calls:
                for key in ('PGHOST', 'PGPASSWORD', 'NODE_OPTIONS'): self.assertNotIn(key, call['keys'])

    def test_init_failure_without_data_is_stopped_proof_and_removed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); binary = self.fake_tools(root / 'bin', initialize=False, status=4, stop=1)
            rehearsal = runner.Rehearsal(binary, root / 'evidence')
            with self.assertRaisesRegex(RuntimeError, 'source-initdb failed'): rehearsal.execute()
            self.assertFalse(rehearsal.clusters['source'].exists())

    def test_running_or_uncertain_cleanup_retains_owned_cluster_and_fails(self):
        for status in (0, 4):
            with self.subTest(status=status), tempfile.TemporaryDirectory() as directory:
                root = Path(directory); binary = self.fake_tools(root / 'bin', status=status)
                output = root / 'evidence'; rehearsal = runner.Rehearsal(binary, output)
                try:
                    with self.assertRaisesRegex(RuntimeError, 'could not prove PostgreSQL stopped'): rehearsal.execute()
                    self.assertTrue(rehearsal.clusters['source'].exists())
                    result = json.loads((output / 'results.json').read_text())
                    self.assertFalse(result['passed']); self.assertIn('retained', result['cleanup_error'])
                finally:
                    # These are fake tools only: no PostgreSQL was launched.
                    shutil.rmtree(rehearsal.clusters['source'])

    def test_cleanup_marker_tamper_never_stops_or_deletes_foreign_path(self):
        cluster = Path(tempfile.mkdtemp(prefix='circles-g29-source.', dir='/tmp'))
        try:
            (cluster / '.g29-owned').write_text('not-owner\n')
            rehearsal = runner.Rehearsal(Path('/nonexistent'), Path('/tmp/unused-g29-evidence'))
            rehearsal.clusters['source'] = cluster
            with self.assertRaisesRegex(RuntimeError, 'ownership marker/path'): rehearsal.cleanup()
            self.assertTrue(cluster.exists())
        finally: shutil.rmtree(cluster)

    def test_stop_failure_after_successful_start_is_acceptance_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); binary = self.fake_tools(root / 'bin', stop=1)
            cluster = Path(tempfile.mkdtemp(prefix='circles-g29-source.', dir='/tmp'))
            (cluster / '.g29-owned').write_text(str(os.getpid())+'\n'); (cluster / 'data').mkdir()
            rehearsal = runner.Rehearsal(binary, root / 'evidence')
            rehearsal.env = runner.clean_environment(root, binary)
            rehearsal.clusters['source'] = cluster
            rehearsal.steps.append({'name': 'source-start', 'exit_code': 0})
            with (root / 'log').open('w') as rehearsal.log:
                with self.assertRaisesRegex(RuntimeError, 'Cleanup stop failed'): rehearsal.cleanup()
            self.assertFalse(cluster.exists())

    def test_timeout_kills_owned_process_group_and_records_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); rehearsal = runner.Rehearsal(Path('/unused'), root / 'evidence')
            rehearsal.env = runner.clean_environment(root, Path('/unused'))
            with (root / 'log').open('w') as rehearsal.log:
                with self.assertRaisesRegex(TimeoutError, 'timed out'):
                    rehearsal.run('slow', ['/usr/bin/python3', '-c', 'import time; time.sleep(30)'], timeout=0.05)
            self.assertEqual(rehearsal.steps[-1], {'name': 'slow', 'exit_code': 124})

    def test_global_deadline_is_finite_but_does_not_prevent_cleanup(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory); rehearsal = runner.Rehearsal(Path('/unused'), root / 'evidence')
            rehearsal.env = runner.clean_environment(root, Path('/unused')); rehearsal.deadline = time.monotonic()-1
            with (root / 'log').open('w') as rehearsal.log:
                with self.assertRaisesRegex(TimeoutError, 'Finite rehearsal deadline'):
                    rehearsal.run('expired', ['/usr/bin/true'])
                rehearsal.run('cleanup-still-bounded', ['/usr/bin/true'], cleanup=True, timeout=1)
            self.assertEqual(rehearsal.steps[-1]['exit_code'], 0)

    def test_exact_source_pin_and_symlink_are_hard_review_failures(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for relative in runner.SOURCES:
                file = root / relative; file.parent.mkdir(parents=True, exist_ok=True); file.write_text('changed\n')
            with self.assertRaisesRegex(ValueError, 'fresh review required'): runner.verify_artifacts(root)
            file = root / next(iter(runner.PINS)); file.unlink(); file.symlink_to(root / 'fixtures/supabase-auth.sql')
            with self.assertRaisesRegex(ValueError, 'artifact unavailable'): runner.verify_artifacts(root)


    def test_generated_roles_skip_only_existing_bootstrap_create(self):
        prefix = 'CREATE ROLE anon;\n'
        suffix = 'ALTER ROLE fixture_superuser WITH SUPERUSER;\nGRANT circles_admin_runtime TO postgres WITH ADMIN OPTION, INHERIT FALSE, SET FALSE GRANTED BY fixture_superuser;\n'
        actual = runner.roles_for_restore(prefix + 'CREATE ROLE fixture_superuser;\n' + suffix)
        self.assertEqual(actual, prefix + '-- Existing fresh initdb fixture_superuser\n' + suffix)
        for text in ('', 'CREATE ROLE fixture_superuser;\n' * 2, 'x' * 1_000_001):
            with self.assertRaisesRegex(RuntimeError, 'manual review'): runner.roles_for_restore(text)

    def test_cleanup_status_timeout_and_directory_removal_failure_are_failures(self):
        for case in ('status-timeout', 'removal-failure'):
            with self.subTest(case=case), tempfile.TemporaryDirectory() as directory:
                root = Path(directory); binary = self.fake_tools(root / 'bin')
                cluster = Path(tempfile.mkdtemp(prefix='circles-g29-source.', dir='/tmp'))
                (cluster / '.g29-owned').write_text(str(os.getpid())+'\n'); (cluster / 'data').mkdir()
                rehearsal = runner.Rehearsal(binary, root / 'evidence')
                rehearsal.env = runner.clean_environment(root, binary); rehearsal.clusters['source'] = cluster
                try:
                    with (root / 'log').open('w') as rehearsal.log:
                        if case == 'status-timeout':
                            with patch.object(runner.subprocess, 'run', side_effect=subprocess.TimeoutExpired('pg_ctl status', 10)):
                                with self.assertRaises(RuntimeError): rehearsal.cleanup()
                        else:
                            with patch.object(runner.shutil, 'rmtree', side_effect=OSError('synthetic deletion failure')):
                                with self.assertRaisesRegex(RuntimeError, 'deletion failure'): rehearsal.cleanup()
                    self.assertTrue(cluster.exists())
                finally: shutil.rmtree(cluster)


if __name__ == '__main__':
    unittest.main()
