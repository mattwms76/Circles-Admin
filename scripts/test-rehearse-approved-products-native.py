#!/usr/bin/env python3
# Author: Grok
"""Pure owned-path safety checks; actual failure cleanup is a separate rehearsal."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

PATH = Path(__file__).with_name('rehearse-approved-products-native.py')
spec = importlib.util.spec_from_file_location('approved_native_safety', PATH)
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)
OWNED = Path('/home/ubuntu/circles-approved-products/parent-native')


class ApprovedNativeSafety(unittest.TestCase):
    def reject_without_start(self, output):
        with patch.object(runner.source, 'Rehearsal') as start:
            with self.assertRaisesRegex(ValueError, 'New owned approved-product'):
                runner.execute(output)
            start.assert_not_called()

    def test_wrong_root_refuses_before_start(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp)/'new'
            self.reject_without_start(output)
            self.assertFalse(output.exists())

    def test_existing_root_refuses_before_start(self):
        with tempfile.TemporaryDirectory(dir=OWNED, prefix='safety-existing.') as tmp:
            self.reject_without_start(Path(tmp))

    def test_traversal_inside_owned_prefix_refuses_before_start(self):
        with tempfile.TemporaryDirectory(dir=OWNED, prefix='safety-traversal.') as tmp:
            output = Path(tmp)/'unused'/'..'/'new'
            self.reject_without_start(output)
            self.assertFalse((Path(tmp)/'new').exists())

    def test_traversal_outside_owned_prefix_refuses_before_start(self):
        self.reject_without_start(OWNED/'..'/'escaped-native-output')

    def test_symlink_parent_refuses_before_start_and_never_writes_target(self):
        with tempfile.TemporaryDirectory(dir=OWNED, prefix='safety-symlink.') as tmp:
            with tempfile.TemporaryDirectory() as target:
                link = Path(tmp)/'alias'
                link.symlink_to(target, target_is_directory=True)
                self.reject_without_start(link/'new')
                self.assertFalse((Path(target)/'new').exists())

    def test_relative_output_refuses_before_start(self):
        self.reject_without_start(Path('relative-native-output'))

    def test_environment_is_allowlisted(self):
        env = runner.source.clean_environment()
        for key in ('CIRCLES_ADMIN_DATABASE_URL', 'DATABASE_URL', 'SUPABASE_MANAGEMENT_PAT', 'MODEL_AI_KEY'):
            self.assertNotIn(key, env)
        self.assertEqual(env['PGPASSFILE'], '/nonexistent/no-pgpass')
        self.assertEqual(env['PGSERVICEFILE'], '/dev/null')

    def test_no_remote_database_or_target_input(self):
        text = PATH.read_text()
        self.assertNotIn("add_argument('--dsn'", text)
        self.assertNotIn("add_argument('--url'", text)
        self.assertIn('output.resolve() != output', text)

    def test_immutable_fixture_and_installer_changes_are_checked(self):
        text = PATH.read_text()
        self.assertIn('Immutable source fixture hash mismatch', text)
        self.assertIn('Installer changed during rehearsal', text)
        self.assertIn('harness.cleanup()', text)
        self.assertIn("'after-start'", text)
        self.assertIn("'after-install'", text)


if __name__ == '__main__':
    unittest.main()
