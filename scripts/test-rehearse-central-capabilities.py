#!/usr/bin/env python3
# Author: Grok
"""No PostgreSQL startup: focused safety and immutable current binder contracts."""
import hashlib, importlib.util, json, os, re, tempfile, unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('central_rehearsal',ROOT/'scripts/rehearse-central-capabilities.py')
central=importlib.util.module_from_spec(spec);spec.loader.exec_module(central)

class CentralSafety(unittest.TestCase):
    def test_credential_free_environment(self):
        env=central.source.clean_environment()
        self.assertEqual(env['PGPASSFILE'],'/nonexistent/no-pgpass')
        self.assertEqual(env['PGSERVICEFILE'],'/dev/null')
        self.assertFalse(any(re.search('PASSWORD|TOKEN|SECRET|DATABASE_URL|PGHOST|PGUSER',key) for key in env))
    def test_fixed_actual_pg17_binary_path(self):
        self.assertEqual(central.source.BIN,Path('/home/ubuntu/pg17/bin'))
        text=Path(central.__file__).read_text()
        self.assertIn("version!=f'{program} (PostgreSQL) 17.11'",text)
    def test_absolute_local_output_only(self):
        for value in ['relative','https://example.invalid','postgres://fixture','/tmp/../etc','/tmp\nunsafe']:
            with self.assertRaises(ValueError):central.source.validate_path(value,'output')
    def test_symlink_output_refused(self):
        with tempfile.TemporaryDirectory(prefix='central-test.') as tmp:
            target=Path(tmp)/'target';target.mkdir();link=Path(tmp)/'link';link.symlink_to(target)
            with self.assertRaises(ValueError):central.source.validate_path(str(link),'output')
    def test_fixture_is_complete_and_immutable(self):
        fixture=(ROOT/'fixtures/circles-source-b22afaf8-schema.sql').read_bytes()
        self.assertEqual(hashlib.sha256(fixture).hexdigest(),'ef1d2d921e11b628f84183e708f778ab16cb6aa1124769e291f51092a1357b55')
        self.assertIn(b'0018_force_rls_and_receipt_key.sql',fixture)
        self.assertNotIn(b'CREATE OR REPLACE FUNCTION circles_admin.native_require_actor(\n  p_operator_id uuid,\n  p_open_id text,\n  p_session_fingerprint text,\n  p_app_id text',fixture)
    def test_binder_has_exact_current_guard_before_function_ddl(self):
        text=central.BINDER.read_text();guard=text.index('DO $current_source_exact_preflight$');ddl=re.search(r'^CREATE OR REPLACE FUNCTION',text,re.M).start()
        self.assertLess(guard,ddl);self.assertIn('exact49 catalog preflight refused',text)
        expected=json.loads(text.split('$current49$',2)[1]);self.assertEqual(len(expected['tables']),49)
        self.assertTrue(all(table['rls_enabled'] and table['rls_forced'] for table in expected['tables']))
        self.assertEqual(sum(len(table['columns']) for table in expected['tables']),320)
    def test_body_sections_are_byte_identical_to_immutable004(self):
        old=(ROOT/'integration/prepared-security-20261027/004_native_application_binding.sql').read_text();new=central.BINDER.read_text()
        pattern=r'CREATE OR REPLACE FUNCTION circles_admin\.(\w+)\s*\(.*?AS\s+(\$\w*\$).*?\2\s*;'
        original={m[1]:m[0] for m in re.finditer(pattern,old,re.S)};successor={m[1]:m[0] for m in re.finditer(pattern,new,re.S)}
        self.assertEqual(len(original),12);self.assertEqual(successor,original)
    def test_never_weakens_current_rls_or_changes_historical004(self):
        text=central.BINDER.read_text()
        self.assertNotRegex(text,r'(?im)^\s*ALTER\s+TABLE.*(?:NO FORCE|DISABLE)\s+ROW\s+LEVEL\s+SECURITY')
        old=(ROOT/'integration/prepared-security-20261027/004_native_application_binding.sql').read_text()
        self.assertIn("'circles_admin_native_users_lock_only'::name, false",old)
        self.assertNotIn("'circles_admin_native_users_lock_only'::name, false",text)
    def test_harness_loads_completed_fixture_without_interposed004(self):
        text=Path(central.__file__).read_text()
        self.assertIn("'whole-already-current-fixture',file=fixture",text)
        self.assertNotIn('source-before-0018',text);self.assertNotIn('fixture.split',text)
        self.assertIn("expected='changed its preserved RLS setting'",text)
        self.assertLess(text.index("'immutable-optional-hold001-before-new-workers'"),text.index("for file in ['002_native_account_safety.sql'"))
    def test_cleanup_always_runs_after_failure(self):
        text=Path(central.__file__).read_text();self.assertIn('finally:\n            cleanup,errors=self.cleanup()',text)
        self.assertIn("choices=['after-start','after-install']",text)
        self.assertIn('signal.SIGINT,signal.SIGTERM',text)

if __name__=='__main__':unittest.main()
