#!/usr/bin/env python3
# Author: Grok
"""Credential-free runner safety tests. Fake local programs, no PostgreSQL/services required."""
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('removal_hold_runner', Path(__file__).with_name('rehearse-removal-hold.py'))
runner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runner)


class SafetyTests(unittest.TestCase):
    def test_child_environment_is_allowlisted_not_pattern_filtered(self):
        with patch.dict(os.environ, {'DATABASE_URL': 'not-used', 'PGHOST': 'remote.invalid', 'PGPORT': '5432', 'PGSERVICE': 'live', 'PGPASSWORD': 'not-used', 'PGOPTIONS': 'bad', 'LD_PRELOAD': '/bad', 'UNRELATED_CREDENTIAL': 'not-used', 'NODE_OPTIONS': '--require=/bad', 'BASH_ENV': '/bad'}, clear=False):
            env = runner.clean_environment('/private/home', Path('/local/pg17/bin'))
        for key in ('DATABASE_URL', 'PGHOST', 'PGPORT', 'PGSERVICE', 'PGPASSWORD', 'LD_PRELOAD', 'UNRELATED_CREDENTIAL', 'NODE_OPTIONS', 'BASH_ENV'):
            self.assertNotIn(key, env)
        self.assertEqual(env['PGPASSFILE'], '/dev/null')
        self.assertEqual(env['PGSERVICEFILE'], '/dev/null')
        self.assertEqual(env['HOME'], '/private/home')

    def test_rejects_url_relative_traversal_and_symlink_paths(self):
        for value in ('postgresql://example.invalid/db', 'relative/bin', '/tmp/a/../b', '/tmp/line\nbreak'):
            with self.assertRaises(ValueError):
                runner.validate_path(value, 'test')
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            (path / 'link').symlink_to(path)
            with self.assertRaises(ValueError):
                runner.validate_path(str(path / 'link'), 'test')

    def test_artifact_change_is_a_hard_review_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for relative in runner.ARTIFACTS:
                file = root / relative
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text('changed prepared bytes\n')
            with self.assertRaisesRegex(ValueError, 'fresh review required'):
                runner.verify_artifacts(root)

    def fake_tools(self, directory, version='17.11', start_failure=True, status=3):
        directory.mkdir()
        source = '''#!/usr/bin/env python3
import json, os, pathlib, sys
name=pathlib.Path(sys.argv[0]).name
args=sys.argv[1:]
record=pathlib.Path(sys.argv[0]).parent/'calls.jsonl'
with record.open('a') as stream:
    stream.write(json.dumps({'program':name,'args':args,'keys':sorted(os.environ)})+'\\n')
if name=='postgres':
    print('postgres (PostgreSQL) __VERSION__')
    sys.exit(0)
if name=='initdb':
    data=pathlib.Path(args[args.index('-D')+1]); data.mkdir()
    (data/'PG_VERSION').write_text('17')
    sys.exit(0)
if name=='pg_ctl':
    if 'status' in args: sys.exit(STATUS)
    if 'stop' in args: sys.exit(0)
    if 'start' in args: sys.exit(START_FAILURE)
sys.exit(99)
'''.replace('__VERSION__', version).replace('START_FAILURE', '1' if start_failure else '0').replace('STATUS', str(status))
        for program in ('postgres', 'initdb', 'pg_ctl', 'psql'):
            file = directory / program
            file.write_text(source)
            file.chmod(0o700)
        return directory

    def test_failed_start_still_stops_and_removes_private_cluster(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bin_path = self.fake_tools(root / 'bin')
            output = root / 'evidence'
            rehearsal = runner.Rehearsal(bin_path, output)
            with patch.dict(os.environ, {'PGHOST': 'do-not-use', 'PGPASSWORD': 'do-not-use', 'NODE_OPTIONS': '--bad'}, clear=False):
                with self.assertRaisesRegex(RuntimeError, 'start failed'):
                    rehearsal.execute()
            self.assertFalse(rehearsal.cluster.exists())
            result = json.loads((output / 'results.json').read_text())
            self.assertFalse(result['passed'])
            self.assertTrue(result['cleanup']['cluster_removed'])
            calls = [json.loads(line) for line in (bin_path / 'calls.jsonl').read_text().splitlines()]
            self.assertTrue(any('stop' in call['args'] for call in calls))
            self.assertTrue(any('status' in call['args'] for call in calls))
            self.assertFalse(any(call['program'] == 'psql' for call in calls))
            for call in calls:
                for key in ('PGHOST', 'PGPASSWORD', 'NODE_OPTIONS'):
                    self.assertNotIn(key, call['keys'])

    def test_running_or_uncertain_status_retains_cluster_and_fails(self):
        for status in (0, 4):
            with self.subTest(status=status), tempfile.TemporaryDirectory() as directory:
                root = Path(directory)
                bin_path = self.fake_tools(root / 'bin', status=status)
                output = root / 'evidence'
                rehearsal = runner.Rehearsal(bin_path, output)
                try:
                    with self.assertRaisesRegex(RuntimeError, 'could not prove PostgreSQL stopped'):
                        rehearsal.execute()
                    self.assertTrue((rehearsal.cluster / 'data' / 'PG_VERSION').exists())
                    result = json.loads((output / 'results.json').read_text())
                    self.assertFalse(result['passed'])
                    self.assertIn('retained', result['cleanup_error'])
                finally:
                    # Only fake programs ran; no PostgreSQL process exists in this safety test.
                    if rehearsal.cluster and rehearsal.cluster.exists():
                        shutil.rmtree(rehearsal.cluster)

    def test_wrong_major_stops_before_init_or_output_creation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            bin_path = self.fake_tools(root / 'bin', version='16.15')
            output = root / 'evidence'
            with self.assertRaisesRegex(ValueError, 'PostgreSQL 17 required'):
                runner.Rehearsal(bin_path, output).execute()
            self.assertFalse(output.exists())
            calls = [json.loads(line) for line in (bin_path / 'calls.jsonl').read_text().splitlines()]
            self.assertEqual([call['program'] for call in calls], ['postgres'])

    def test_existing_output_refuses_without_touching_it(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            output = root / 'evidence'
            output.mkdir()
            sentinel = output / 'keep'
            sentinel.write_text('preserve')
            with self.assertRaisesRegex(ValueError, 'NEW private directory'):
                runner.Rehearsal(root / 'missing-bin', output).execute()
            self.assertEqual(sentinel.read_text(), 'preserve')

    def test_timeout_kills_child_process_group_and_records_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            rehearsal = runner.Rehearsal(Path('/unused'), Path(directory))
            rehearsal.env = runner.clean_environment(directory, Path('/unused'))
            rehearsal.log = io.StringIO()
            with (Path(directory) / 'log').open('w') as rehearsal.log:
                with self.assertRaisesRegex(TimeoutError, 'timed out'):
                    rehearsal.run('slow', ['/usr/bin/python3', '-c', 'import time; time.sleep(30)'], timeout=0.05)
            self.assertEqual(rehearsal.steps[-1], {'name': 'slow', 'exit_code': 124})


if __name__ == '__main__':
    unittest.main()
