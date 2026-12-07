#!/usr/bin/env python3
# Author: Grok
"""Focused pure safety tests; does not create any PostgreSQL cluster."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

PATH = Path(__file__).with_name('rehearse-coordinated-http.py')
spec = importlib.util.spec_from_file_location('central_http', PATH)
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class CentralHttpSafety(unittest.TestCase):
    def test_environment_is_allowlisted_and_has_no_credentials(self):
        env = runner.source.clean_environment()
        self.assertNotIn('CIRCLES_ADMIN_DATABASE_URL', env)
        self.assertNotIn('SUPABASE_MANAGEMENT_PAT', env)
        self.assertNotIn('MODEL_AI_KEY', env)
        self.assertEqual(env['PGSERVICEFILE'], '/dev/null')

    def test_runner_has_no_remote_database_input(self):
        text = PATH.read_text()
        self.assertNotIn("add_argument('--dsn'", text)
        self.assertNotIn("add_argument('--url'", text)
        self.assertIn('Owned central HTTP evidence root required', text)

    def test_wrong_output_root_refuses_before_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, 'Owned central HTTP'):
                runner.execute(Path(tmp)/'new')
            self.assertFalse((Path(tmp)/'new').exists())

    def test_existing_output_refuses_before_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaisesRegex(ValueError, 'new and outside'):
                runner.execute(Path(tmp))

    def test_installer_uses_current_binding_not_interposed_historical004(self):
        text = PATH.read_text()
        self.assertIn('000_current_source_binding.sql', text)
        self.assertNotIn("('unchanged-app-binding004'", text)
        self.assertLess(text.index("'complete-current-FORCE49-source'"), text.index("('current-source-binding'"))

    def test_optional_hold_precedes_privilege_deltas(self):
        text = PATH.read_text()
        self.assertLess(text.index("('unchanged-optional-soft-hold'"), text.index("('account-safety'"))
        self.assertIn('006_feature_settings_current_owner.sql', text)

    def test_actual_suite_is_outside_default_discovery(self):
        default = (runner.ROOT/'vitest.config.ts').read_text()
        self.assertNotIn('*.acceptance.ts', default)
        dedicated = (runner.ROOT/'vitest.coordinated.config.ts').read_text()
        self.assertIn('coordinated-http.acceptance.ts', dedicated)

    def test_new_reader_body_is_byte_equal_and_transient_authority_revoked(self):
        root = runner.ROOT/'integration/prepared-cross-app-20261205'
        old = (root/'001_feature_settings.sql').read_text()
        new = (root/'006_feature_settings_current_owner.sql').read_text()
        body = lambda text: text.split('AS $reader$')[1].split('$reader$;')[0]
        self.assertEqual(body(old), body(new))
        self.assertIn('REVOKE circles_admin_feature_reader FROM postgres;', new)
        self.assertIn('REVOKE CREATE ON SCHEMA circles_admin FROM circles_admin_feature_reader;', new)

    def test_step_up_windows_follow_assignment_before_source_identity(self):
        text = PATH.read_text()
        self.assertLess(text.index("('unchanged-handoff'"),text.index("('unchanged-assignment'"))
        self.assertLess(text.index("('unchanged-assignment'"),text.index("('unchanged-step-up-windows'"))
        self.assertLess(text.index("('unchanged-step-up-windows'"),text.index("('unchanged-source-identity'"))

if __name__ == '__main__':
    unittest.main()
