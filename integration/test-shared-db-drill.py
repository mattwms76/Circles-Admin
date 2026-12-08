#!/usr/bin/env python3
# Author: Grok
"""Safety-only tests: never launch a server, connect to a database or read .env."""
from contextlib import redirect_stderr
import importlib.util
import io
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location(
    'shared_db_drill', Path(__file__).with_name('run-shared-db-drill.py'))
drill = importlib.util.module_from_spec(spec)
spec.loader.exec_module(drill)


class DrillSafetyTests(unittest.TestCase):
    def assert_refused(self, env, arguments, message):
        stderr = io.StringIO()
        with patch.dict(os.environ, env, clear=True), \
                patch.object(sys, 'argv', ['run-shared-db-drill.py', *arguments]), \
                patch.object(drill.subprocess, 'check_output') as command, \
                patch.object(drill, 'run') as run, \
                patch.object(drill.tempfile, 'TemporaryDirectory') as temp, \
                patch.object(drill.Path, 'mkdir') as mkdir, \
                redirect_stderr(stderr):
            with self.assertRaises(SystemExit) as stopped:
                drill.main()
            self.assertEqual(stopped.exception.code, 2)
            command.assert_not_called()
            run.assert_not_called()
            temp.assert_not_called()
            mkdir.assert_not_called()
        self.assertIn(message, stderr.getvalue())
        return stderr.getvalue()

    def arguments(self, app='/tmp/pinned-app', output='/tmp/new-evidence'):
        return ['--app', app, '--output', output]

    def test_explicit_opt_in_required_before_any_side_effect(self):
        self.assert_refused({}, self.arguments(), 'explicitly opt in')

    def test_other_truthy_values_do_not_opt_in(self):
        for value in ('true', 'yes', '0', '2'):
            with self.subTest(value=value):
                self.assert_refused({'CIRCLES_ADMIN_LOCAL_INTEROP': value},
                                    self.arguments(), 'explicitly opt in')

    def test_inherited_database_provider_and_auth_settings_are_refused(self):
        for key in ('DATABASE_URL', 'DB_URL', 'OWNER_DSN', 'APP_DSN',
                    'CIRCLES_ADMIN_DATABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY',
                    'PGPASSWORD', 'PGHOST', 'INTEROP_DB_PASSWORD',
                    'VITE_SUPABASE_URL', 'OAUTH_SECRET', 'JWT_SECRET',
                    'CIRCLES_ADMIN_SESSION_SECRET', 'CIRCLES_ADMIN_OAUTH_API_URL'):
            with self.subTest(key=key):
                output = self.assert_refused(
                    {'CIRCLES_ADMIN_LOCAL_INTEROP': '1', key: 'do-not-echo-credential'},
                    self.arguments(), 'Inherited database/provider configuration is forbidden')
                self.assertNotIn('do-not-echo-credential', output)

    def test_dsn_and_url_inputs_are_refused_in_both_path_arguments(self):
        for value in ('postgresql://owner:secret@remote.invalid/postgres',
                      'postgres://owner:secret@127.0.0.1/postgres',
                      'host=remote.invalid dbname=postgres user=owner',
                      'HOSTADDR=127.0.0.1 password=secret',
                      'https://provider.invalid/fixture'):
            for target in ('app', 'output'):
                with self.subTest(value=value, target=target):
                    self.assert_refused({'CIRCLES_ADMIN_LOCAL_INTEROP': '1'},
                                        self.arguments(**{target: value}),
                                        'DSN/URL inputs are forbidden')

    def test_unknown_connection_argument_is_refused(self):
        self.assert_refused({'CIRCLES_ADMIN_LOCAL_INTEROP': '1'},
                            [*self.arguments(), '--dsn', 'synthetic-only'],
                            'unrecognized arguments')

    def test_child_environment_is_allowlisted_and_discards_inherited_values(self):
        with patch.dict(os.environ, {'DATABASE_URL': 'do-not-copy',
                                     'SUPABASE_SERVICE_ROLE_KEY': 'do-not-copy',
                                     'PGSERVICE': 'do-not-copy'}, clear=True), \
                patch.object(drill.shutil, 'which', return_value='/usr/bin/node'):
            env = drill.clean_env(Path('/tmp/fixture-home'))
        self.assertEqual(set(env), {'HOME', 'PATH', 'LANG', 'LC_ALL', 'CI',
                                    'NO_COLOR', 'NODE_ENV', 'INTEROP_FIXTURE'})
        self.assertEqual(env['HOME'], '/tmp/fixture-home')
        self.assertEqual(env['INTEROP_FIXTURE'], '1')
        self.assertNotIn('do-not-copy', env.values())

    def test_non_pinned_app_is_refused_before_fixture_creation(self):
        with patch.dict(os.environ, {'CIRCLES_ADMIN_LOCAL_INTEROP': '1'}, clear=True), \
                patch.object(sys, 'argv', ['drill', *self.arguments()]), \
                patch.object(drill.subprocess, 'check_output', return_value='bad0000\n'), \
                patch.object(drill.Path, 'mkdir') as mkdir, \
                patch.object(drill.tempfile, 'TemporaryDirectory') as temp, \
                redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                drill.main()
            mkdir.assert_not_called()
            temp.assert_not_called()

    def test_dirty_app_is_refused_before_fixture_creation(self):
        with patch.dict(os.environ, {'CIRCLES_ADMIN_LOCAL_INTEROP': '1'}, clear=True), \
                patch.object(sys, 'argv', ['drill', *self.arguments()]), \
                patch.object(drill.subprocess, 'check_output', side_effect=['390ac0f\n', ' M source.ts\n']), \
                patch.object(drill.Path, 'mkdir') as mkdir, \
                patch.object(drill.tempfile, 'TemporaryDirectory') as temp, \
                redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):
                drill.main()
            mkdir.assert_not_called()
            temp.assert_not_called()


if __name__ == '__main__':
    unittest.main()
