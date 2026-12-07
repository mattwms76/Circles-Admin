#!/usr/bin/env python3
# Author: Grok
"""G11 harness safety tests; cleanup failure injections are explicitly mocks."""
import importlib.util
import io
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('g11',Path(__file__).with_name('rehearse-g11-restore-hold.py'))
g11 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g11)


class G11RunnerSafety(unittest.TestCase):
    def runner(self):
        runner=g11.Drill('/tmp/g11-unit-output-not-created')
        runner.log=io.StringIO()
        return runner

    def test_environment_credential_and_loader_cleared(self):
        with patch.dict(os.environ,{'PGHOST':'remote','PGPASSWORD':'secret','DATABASE_URL':'forbidden','SUPABASE_DATABASE_URL':'forbidden','NODE_OPTIONS':'forbidden'}):
            runner=self.runner()
        self.assertFalse({'PGHOST','PGPASSWORD','DATABASE_URL','SUPABASE_DATABASE_URL','NODE_OPTIONS'} & runner.env.keys())
        self.assertEqual(runner.env['PGPASSFILE'],'/nonexistent/no-pgpass')

    def test_reject_url_dsn_relative_symlink_traversal(self):
        for value in ['postgresql://secret@remote/db','relative','/tmp/../other','/tmp/x\ny']:
            with self.subTest(value=value),self.assertRaises(ValueError):
                g11.Drill(value)
        with tempfile.TemporaryDirectory(prefix='g11-path.') as directory:
            alias=Path(directory)/'alias';alias.symlink_to('/tmp')
            with self.assertRaises(ValueError):
                g11.Drill(str(alias/'output'))

    def test_literals_escape_and_preserve_null(self):
        self.assertEqual(g11.literal("a'b"),"'a''b'")
        self.assertEqual(g11.literal(None),'NULL')
        self.assertEqual(g11.literal(12),"'12'")

    def test_existing_output_refused_before_start(self):
        with tempfile.TemporaryDirectory(prefix='g11-existing.') as directory:
            runner=g11.Drill(directory)
            with patch.object(runner,'start') as start,self.assertRaises(ValueError):
                runner.execute_drill()
            start.assert_not_called()

    def test_expired_deadline_does_not_launch(self):
        runner=self.runner();runner.deadline=time.monotonic()-1
        with patch.object(g11.source.subprocess,'Popen') as child,self.assertRaises(TimeoutError):
            runner.run('expired',['/usr/bin/true'])
        child.assert_not_called()

    def test_timeout_terminates_actual_owned_subprocess(self):
        runner=self.runner()
        with self.assertRaises(TimeoutError):
            runner.run('timeout',['/usr/bin/python3','-c','import time;time.sleep(5)'],timeout=.05)
        self.assertIsNotNone(runner.steps[-1]['exitCode'])
        self.assertTrue(runner.steps[-1]['boundedFailure'])

    def test_output_bound_terminates_actual_owned_subprocess(self):
        runner=self.runner()
        with self.assertRaisesRegex(RuntimeError,'bounded output exceeded'):
            runner.run('output',['/usr/bin/python3','-c',"print('x'*5000000)"])
        self.assertTrue(runner.steps[-1]['boundedFailure'])

    def owned(self,runner):
        path=Path(tempfile.mkdtemp(prefix='circles-schema-b22-g11.',dir='/tmp'))
        (path/'.schema-owned').write_text(str(os.getpid())+'\n')
        (path/'data').mkdir()
        runner.clusters['g11']={'path':path,'started':True}
        return path

    def test_mock_stop_failure_is_failure_after_stopped_proof(self):
        runner=self.runner();path=self.owned(runner)
        try:
            with patch.object(runner,'run',side_effect=RuntimeError('mock stop failure')):
                with patch.object(g11.source.subprocess,'run',return_value=subprocess.CompletedProcess([],3)):
                    cleanup,errors=runner.cleanup()
            self.assertTrue(errors)
            self.assertTrue(cleanup['g11']['removed'])
            self.assertIn('Owned stop failed',cleanup['g11']['error'])
        finally:
            shutil.rmtree(path,ignore_errors=True)

    def test_mock_removal_failure_is_failure_and_path_retained(self):
        runner=self.runner();path=self.owned(runner)
        try:
            with patch.object(runner,'run'):
                with patch.object(g11.source.subprocess,'run',return_value=subprocess.CompletedProcess([],3)):
                    with patch.object(g11.source.shutil,'rmtree',side_effect=OSError('mock removal failure')):
                        cleanup,errors=runner.cleanup()
            self.assertTrue(errors)
            self.assertFalse(cleanup['g11']['removed'])
            self.assertTrue(path.exists())
        finally:
            shutil.rmtree(path,ignore_errors=True)

    def test_frozen_call_has_exact_context_and_post_only_signature(self):
        sql=self.runner().call_sql(target=42,request=7,note="source's reason")
        self.assertTrue(sql.startswith('SET ROLE circles_admin_runtime; SELECT circles_admin.native_post_restore('))
        self.assertIn("'source''s reason','42'",sql)
        self.assertIn('000000000007',sql)


if __name__=='__main__':
    unittest.main(verbosity=2)
