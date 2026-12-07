#!/usr/bin/env python3
# Author: Grok
"""Offline regressions for finite verifier selection, environment and process handling."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, call, patch

SPEC = importlib.util.spec_from_file_location(
    "enhancement_verifier", Path(__file__).with_name("verify-enhancements.py")
)
verifier = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(verifier)


class VerifierTests(unittest.TestCase):
    def test_all_scope_checks_and_database_gate_are_selected_once(self):
        commands = verifier.verification_commands(Path("/private/results"))
        args = [entry[1] for entry in commands]
        self.assertEqual(args.count(["pnpm", "check:all"]), 1)
        self.assertEqual(args.count(["pnpm", "test:all"]), 1)
        self.assertEqual(args.count(["pnpm", "check:db"]), 1)
        self.assertNotIn(["pnpm", "check"], args)
        self.assertNotIn(["pnpm", "test"], args)
        self.assertNotIn(["bash", "scripts/rehearse-admin.sh"], args)

    def test_environment_drops_unmatched_credentials_and_pg_connection_settings(self):
        with patch.dict(os.environ, {
            "PGHOST": "not-used", "PGSERVICE": "live", "NODE_OPTIONS": "--bad",
            "UNRELATED_CREDENTIAL": "not-used", "DATABASE_URL": "not-used",
            "POSTGRES_BIN": "/local/pg17/bin",
        }):
            env = verifier.verification_environment()
        self.assertEqual(env["POSTGRES_BIN"], "/local/pg17/bin")
        for key in ("PGHOST", "PGSERVICE", "NODE_OPTIONS", "UNRELATED_CREDENTIAL", "DATABASE_URL"):
            self.assertNotIn(key, env)
        self.assertEqual(env["PGPASSFILE"], "/dev/null")

    def test_success_returns_child_exit_without_signals(self):
        child = Mock(pid=123)
        child.wait.return_value = 0
        with patch.object(verifier.os, "killpg") as kill:
            self.assertEqual(verifier.wait_for_verification_process(child, 600), 0)
        child.wait.assert_called_once_with(timeout=600)
        kill.assert_not_called()

    def test_timeout_allows_cleanup_and_returns_timeout_exit(self):
        child = Mock(pid=123)
        child.wait.side_effect = [subprocess.TimeoutExpired("fixture", 600), 0]
        with patch.object(verifier.os, "killpg") as kill:
            self.assertEqual(verifier.wait_for_verification_process(child, 600), 124)
        self.assertEqual(child.wait.call_args_list, [call(timeout=600), call(timeout=60)])
        kill.assert_called_once_with(123, signal.SIGTERM)

    def test_timeout_escalates_only_after_cleanup_grace_expires(self):
        child = Mock(pid=123)
        child.wait.side_effect = [
            subprocess.TimeoutExpired("fixture", 1800),
            subprocess.TimeoutExpired("fixture", 60),
            0,
        ]
        with patch.object(verifier.os, "killpg") as kill:
            self.assertEqual(verifier.wait_for_verification_process(child, 1800), 124)
        self.assertEqual(child.wait.call_args_list, [call(timeout=1800), call(timeout=60), call(timeout=10)])
        self.assertEqual(kill.call_args_list, [call(123, signal.SIGTERM), call(123, signal.SIGKILL)])

    def test_interrupt_cleans_up_and_reraises_the_same_exception(self):
        child = Mock(pid=123)
        interruption = KeyboardInterrupt()
        child.wait.side_effect = [interruption, 0]
        with patch.object(verifier.os, "killpg") as kill:
            with self.assertRaises(KeyboardInterrupt) as caught:
                verifier.wait_for_verification_process(child, 600)
        self.assertIs(caught.exception, interruption)
        self.assertEqual(child.wait.call_args_list, [call(timeout=600), call(timeout=60)])
        kill.assert_called_once_with(123, signal.SIGTERM)

    def test_stage_records_output_exit_and_existing_timeout_budgets(self):
        for name, timeout, exit_code in [("typescript-all", 600, 0), ("database-all", 1800, 2)]:
            with self.subTest(name=name), tempfile.TemporaryDirectory() as directory:
                output = Path(directory)
                env = {"CI": "true"}
                child = Mock(pid=123)

                def start(*args, **kwargs):
                    kwargs["stdout"].write("synthetic stage output\n")
                    return child

                with patch.object(verifier.subprocess, "Popen", side_effect=start) as popen, \
                     patch.object(verifier, "wait_for_verification_process", return_value=exit_code) as wait, \
                     patch.object(verifier.time, "monotonic", side_effect=[1.0, 2.25]):
                    result = verifier.run_verification_check(name, ["fixture-command"], output, env)
                wait.assert_called_once_with(child, timeout)
                self.assertEqual(popen.call_args.args, (["fixture-command"],))
                self.assertEqual(popen.call_args.kwargs["cwd"], verifier.ROOT)
                self.assertIs(popen.call_args.kwargs["env"], env)
                self.assertTrue(popen.call_args.kwargs["start_new_session"])
                self.assertEqual(popen.call_args.kwargs["stderr"], subprocess.STDOUT)
                self.assertEqual(result, {
                    "name": name, "command": ["fixture-command"], "exit_code": exit_code,
                    "seconds": round(2.25 - 1.0, 2), "log": str(output / f"{name}.log"),
                })
                self.assertEqual(Path(result["log"]).read_text(), "synthetic stage output\n")


    def test_main_persists_the_stage_before_announcing_its_exit(self):
        for code in (0, 2):
            with self.subTest(code=code), tempfile.TemporaryDirectory() as directory:
                output = Path(directory) / "evidence"
                child = Mock(pid=123)
                child.wait.return_value = code
                announcements = []

                def announce(message, **kwargs):
                    if message == f"fixture-stage: exit {code}":
                        saved = json.loads((output / "results.json").read_text())
                        self.assertEqual(len(saved), 1)
                        self.assertEqual(saved[0]["name"], "fixture-stage")
                        self.assertEqual(saved[0]["exit_code"], code)
                        self.assertEqual(saved[0]["command"], ["fixture-command"])
                        announcements.append(message)

                with patch.object(verifier.sys, "argv", ["verify", str(output)]), \
                     patch.object(verifier, "verification_commands", return_value=[("fixture-stage", ["fixture-command"])]), \
                     patch.object(verifier.subprocess, "Popen", return_value=child), \
                     patch("builtins.print", side_effect=announce):
                    self.assertEqual(verifier.main(), int(code != 0))
                self.assertEqual(announcements, [f"fixture-stage: exit {code}"])

    def test_main_does_not_announce_exit_when_evidence_write_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "evidence"
            child = Mock(pid=123)
            child.wait.return_value = 0
            with patch.object(verifier.sys, "argv", ["verify", str(output)]), \
                 patch.object(verifier, "verification_commands", return_value=[("fixture-stage", ["fixture-command"])]), \
                 patch.object(verifier.subprocess, "Popen", return_value=child), \
                 patch.object(verifier.Path, "write_text", side_effect=OSError("synthetic evidence-write failure")), \
                 patch("builtins.print") as announce:
                with self.assertRaisesRegex(OSError, "synthetic evidence-write failure"):
                    verifier.main()
            self.assertNotIn(call("fixture-stage: exit 0", flush=True), announce.call_args_list)
            self.assertFalse((output / "results.json").exists())


if __name__ == "__main__":
    unittest.main()
