#!/usr/bin/env python3
# Author: Grok
"""Focused runner tests. Cleanup mocks are NOT SQL/native proof.

Actual PG SQL/fixture replay and injected finite failure drills are separate CLI
executions whose evidence is saved outside the repository.
"""
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location('source_b22', Path(__file__).with_name('rehearse-source-b22afaf8.py'))
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)


class SourceSafetyTests(unittest.TestCase):
    def test_no_inherited_credentials_or_loader_environment(self):
        with patch.dict(os.environ, {'SUPABASE_DATABASE_URL':'forbidden','DATABASE_URL':'forbidden',
                                     'PGHOST':'remote','PGPASSWORD':'forbidden','NODE_OPTIONS':'forbidden',
                                     'HOME':'/credential-home','PATH':'/untrusted-bin'}):
            env = M.clean_environment()
        self.assertEqual(env['PATH'], '/usr/bin:/bin')
        self.assertEqual(env['HOME'], '/nonexistent')
        self.assertFalse({'SUPABASE_DATABASE_URL','DATABASE_URL','PGHOST','PGPASSWORD','NODE_OPTIONS'} & env.keys())

    def test_rejects_urls_and_noncanonical_paths(self):
        for value in ('postgresql://user:secret@host/db','https://localhost','/tmp/../data','data','/tmp/x\ny','/tmp/x\x00y'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                M.validate_path(value, 'test')

    def test_symlink_path_rejected(self):
        with tempfile.TemporaryDirectory(prefix='source-safe-test.') as directory:
            target = Path(directory)/'target'; target.mkdir()
            link = Path(directory)/'link'; link.symlink_to(target, target_is_directory=True)
            with self.assertRaises(ValueError):
                M.validate_path(str(link), 'test')

    def test_absolute_local_path_accepted(self):
        self.assertEqual(M.validate_path('/tmp/source-safe-path', 'test'), Path('/tmp/source-safe-path'))

    def test_new_evidence_directory_only(self):
        with self.assertRaises(ValueError):
            M.Rehearsal(M.ROOT).execute()

    def test_explicit_order_is_unique(self):
        self.assertEqual(len(M.ORDER), len(set(M.ORDER)))
        self.assertFalse(set(M.ORDER) & set(M.UNSUPPORTED))

    def test_root_content_space_after_exact_prerequisites(self):
        index = M.ORDER.index('drizzle/0005_content_space.sql')
        self.assertGreater(index, M.ORDER.index('operations/migrations/0037_circles_age_spaces.sql'))
        self.assertGreater(index, M.ORDER.index('operations/migrations/0033_circles_stories.sql'))
        self.assertLess(index, M.ORDER.index('operations/migrations/0038_circles_dm_safety.sql'))

    def test_admin_prerequisites_before_invoker_and_policy_hardening(self):
        after = M.ORDER.index('operations/migrations/0013_circles_ops_moderation_health.sql')
        self.assertLess(after, M.ORDER.index('operations/migrations/0020_circles_admin_invoker_search_paths.sql'))
        self.assertLess(after, M.ORDER.index('operations/migrations/0021_circles_duplicate_policy_consolidation.sql'))

    def test_unsupported_history_not_silently_skipped_or_rewritten(self):
        self.assertEqual(len(M.UNSUPPORTED), 4)
        self.assertIn('syntax error', M.UNSUPPORTED['operations/migrations/0016_audit_remediation.sql'])
        self.assertIn('incompatible existing primary key', M.UNSUPPORTED['operations/migrations/0022_circles_publish_receipt_primary_key.sql'])

    def test_actual_git_inventory_matches_order_and_provenance(self):
        source, admin = M.inventory()
        manifest = json.loads((M.ROOT/M.PROVENANCE).read_text())
        self.assertEqual(len(source), len(M.ORDER)+len(M.UNSUPPORTED))
        for entry in manifest['executionOrder']+manifest['unsupportedBoundaries']:
            self.assertEqual(M.digest(source[entry['path']]), entry['sha256'])
        for entry in manifest['adminPrerequisites']:
            self.assertEqual(M.digest(admin[entry['path']]), entry['sha256'])

    def test_fixture_preserves_every_executed_source_byte(self):
        source, admin = M.inventory()
        fixture = M.fixture_bytes(source, admin)
        self.assertEqual(fixture, (M.ROOT/M.FIXTURE).read_bytes())
        for path in M.ORDER:
            self.assertIn(source[path], fixture)
        for path in M.UNSUPPORTED:
            self.assertNotIn(f'-- BEGIN UNMODIFIED b22 SOURCE {path}'.encode(), fixture)

    def test_provenance_pins_catalog_and_fixture(self):
        manifest = json.loads((M.ROOT/M.PROVENANCE).read_text())
        self.assertEqual(manifest['sourceCommit'], M.COMMIT)
        self.assertEqual(manifest['sourceTree'], M.TREE)
        self.assertFalse(manifest['fullExternalPlatformEquivalent'])
        self.assertFalse(manifest['dataReadAllowlistExpanded'])
        self.assertEqual(manifest['catalogSha256'], M.digest((M.ROOT/M.GENERATED).read_bytes()))
        self.assertEqual(manifest['fixtureSha256'], M.digest((M.ROOT/M.FIXTURE).read_bytes()))

    def test_catalog_formatter_preserves_exact_metadata(self):
        catalog = json.loads((M.ROOT/M.GENERATED).read_text())
        formatted = M.catalog_bytes(catalog)
        self.assertEqual(json.loads(formatted), catalog)
        self.assertEqual(formatted, (M.ROOT/M.GENERATED).read_bytes())
        self.assertIn(b'"values": ["like", "love", "celebrate", "support"]', formatted)

    def test_capture_shape_is_existing_metadata_shape(self):
        catalog = json.loads((M.ROOT/M.GENERATED).read_text())
        self.assertEqual(set(catalog), {'schema','capturedAt','metadataOnly','tables','enums'})
        self.assertEqual(len(catalog['tables']),49)
        for table in catalog['tables']:
            self.assertEqual(set(table), {'table_schema','table_name','table_type','rls_enabled','rls_forced','columns','constraints','indexes','policies'})
            for column in table['columns']:
                self.assertEqual(set(column), {'name','type','default','identity','nullable','udt_name','udt_schema','maxLength'})
                self.assertIn(column['nullable'], ('YES','NO'))

    def test_source_current_markers_and_private_tables_are_metadata_only(self):
        catalog = json.loads((M.ROOT/M.GENERATED).read_text())
        tables = {t['table_name']:t for t in catalog['tables']}
        for name in ('contentTakedowns','safetyReports','moderationAppeals','userAgeRecords','devicePushTokens','postVideoPosters'):
            self.assertIn(name,tables)
        self.assertEqual({c['name'] for c in tables['contentTakedowns']['columns']} & {'purgeAfter','purgedAt'}, {'purgeAfter','purgedAt'})
        for name in ('posts','socialUploads','circles'):
            self.assertIn('space', {c['name'] for c in tables[name]['columns']})
        self.assertTrue(all(t['rls_enabled'] and t['rls_forced'] for t in tables.values()))
        self.assertEqual(next(e['values'] for e in catalog['enums'] if e['type_name']=='reaction_type'), ['like','love','celebrate','support'])

    def test_synthetic_seam_never_executes_scheduled_command(self):
        self.assertNotIn('EXECUTE command',M.PRELUDE)
        self.assertNotIn('CREATE EXTENSION',M.PRELUDE)
        self.assertNotIn('PASSWORD',M.PRELUDE)
        self.assertNotIn('CREATE TABLE private.',M.PRELUDE)
        self.assertIn('SYNTHETIC LOCAL PLATFORM SEAMS',M.PRELUDE)

    def test_metadata_queries_do_not_read_source_rows(self):
        query = M.capture_sql()+M.EXTENDED_SQL
        self.assertNotIn('FROM circles_app.',query)
        self.assertIn('pg_catalog.pg_attribute',query)
        self.assertIn('LIMIT 1;',query)

    def runner(self):
        runner = M.Rehearsal('/tmp/source-unit-output-not-created')
        runner.log = io.StringIO()
        return runner

    def test_bounded_command_timeout_kills_owned_child(self):
        runner = self.runner()
        with self.assertRaises(TimeoutError):
            runner.run('timeout-test',['/usr/bin/python3','-c','import time;time.sleep(5)'],timeout=0.05)
        self.assertTrue(runner.steps[-1]['boundedFailure'])
        self.assertIsNotNone(runner.steps[-1]['exitCode'])

    def test_bounded_output_kills_owned_child(self):
        runner = self.runner()
        with self.assertRaisesRegex(RuntimeError,'bounded output exceeded'):
            runner.run('output-test',['/usr/bin/python3','-c',"import sys;sys.stdout.write('x'*5000000)"])
        self.assertTrue(runner.steps[-1]['boundedFailure'])

    def test_expired_overall_deadline_never_starts_command(self):
        runner = self.runner(); runner.deadline = time.monotonic()-1
        with patch.object(M.subprocess,'Popen') as child, self.assertRaises(TimeoutError):
            runner.run('expired',['/usr/bin/true'])
        child.assert_not_called()

    def test_exact_refusal_required_not_any_error(self):
        runner = self.runner()
        with self.assertRaisesRegex(RuntimeError,'exact unsupported boundary'):
            runner.run('wrong-refusal',['/usr/bin/python3','-c',"print('wrong');raise SystemExit(1)"],expected='exact')

    def owned_cluster(self, runner):
        path = Path(tempfile.mkdtemp(prefix='circles-schema-b22-source.',dir='/tmp'))
        (path/'.schema-owned').write_text(str(os.getpid())+'\n')
        (path/'data').mkdir()
        runner.clusters['source']={'path':path,'started':True}
        return path

    def test_cleanup_mock_stop_and_removal_success(self):
        runner=self.runner(); path=self.owned_cluster(runner)
        with patch.object(runner,'run'), patch.object(M.subprocess,'run',return_value=subprocess.CompletedProcess([],3)):
            result, errors=runner.cleanup()
        self.assertEqual(errors,[]);self.assertFalse(path.exists());self.assertTrue(result['source']['removed'])

    def test_cleanup_stop_failure_is_not_accepted_after_status_stopped(self):
        runner=self.runner(); path=self.owned_cluster(runner)
        with patch.object(runner,'run',side_effect=RuntimeError('stop failed')), patch.object(M.subprocess,'run',return_value=subprocess.CompletedProcess([],3)):
            result, errors=runner.cleanup()
        self.assertTrue(errors);self.assertFalse(path.exists());self.assertIn('stop failed',result['source']['error'])

    def test_cleanup_retains_cluster_when_stopped_not_proven(self):
        runner=self.runner();path=self.owned_cluster(runner)
        try:
            with patch.object(runner,'run'), patch.object(M.subprocess,'run',return_value=subprocess.CompletedProcess([],0)):
                result,errors=runner.cleanup()
            self.assertTrue(errors);self.assertTrue(path.exists());self.assertFalse(result['source']['removed'])
        finally:
            M.shutil.rmtree(path)

    def test_cleanup_marker_failure_never_stops_or_deletes(self):
        runner=self.runner();path=self.owned_cluster(runner)
        (path/'.schema-owned').write_text('other-owner\n')
        try:
            with patch.object(runner,'run') as stop,patch.object(M.subprocess,'run') as status:
                result,errors=runner.cleanup()
            self.assertTrue(errors);stop.assert_not_called();status.assert_not_called();self.assertTrue(path.exists())
        finally:
            M.shutil.rmtree(path)

    def test_cleanup_removal_failure_reported(self):
        runner=self.runner();path=self.owned_cluster(runner)
        try:
            with patch.object(runner,'run'),patch.object(M.subprocess,'run',return_value=subprocess.CompletedProcess([],3)),patch.object(M.shutil,'rmtree',side_effect=OSError('remove failed')):
                result,errors=runner.cleanup()
            self.assertTrue(errors);self.assertIn('remove failed',result['source']['error']);self.assertTrue(path.exists())
        finally:
            M.shutil.rmtree(path)


if __name__=='__main__':
    unittest.main(verbosity=2)
