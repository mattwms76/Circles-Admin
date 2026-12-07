#!/usr/bin/env python3
# Author: Grok
"""Focused synthetic tests for scripts/review-unused-indexes.py."""

from __future__ import annotations

import ast
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT_PATH = ROOT / "scripts" / "review-unused-indexes.py"
FIXTURES = ROOT / "fixtures" / "security-unused-index-review-20261027"

spec = importlib.util.spec_from_file_location("review_unused_indexes", SCRIPT_PATH)
assert spec is not None and spec.loader is not None
review_unused_indexes = importlib.util.module_from_spec(spec)
spec.loader.exec_module(review_unused_indexes)


class UnusedIndexReviewTests(unittest.TestCase):
    def review_fixture(self, fixture_name: str) -> dict:
        saved = json.loads((FIXTURES / fixture_name).read_text(encoding="utf-8"))
        return review_unused_indexes.build_review(saved)

    def decisions_by_name(self, report: dict) -> dict[str, dict]:
        return {item["index_name"]: item for item in report["decisions"]}

    def test_zero_scan_primary_unique_fk_and_other_protected_indexes_stay_keep(self) -> None:
        report = self.review_fixture("protected-and-reviewable.json")
        decisions = self.decisions_by_name(report)

        self.assertEqual("keep", decisions["accounts_pkey"]["decision"])
        self.assertIn("primary_index", decisions["accounts_pkey"]["reasons"])
        self.assertEqual("keep", decisions["accounts_email_key"]["decision"])
        self.assertIn("unique_index", decisions["accounts_email_key"]["reasons"])
        self.assertEqual("keep", decisions["orders_account_created_idx"]["decision"])
        self.assertIn("foreign_key_leading_columns", decisions["orders_account_created_idx"]["reasons"])
        self.assertEqual("keep", decisions["events_exclusion_backing_idx"]["decision"])
        self.assertIn("constraint_dependency", decisions["events_exclusion_backing_idx"]["reasons"])
        self.assertEqual("keep", decisions["events_replica_identity_idx"]["decision"])
        self.assertIn("replica_identity_index", decisions["events_replica_identity_idx"]["reasons"])
        self.assertEqual("keep", decisions["events_invalid_idx"]["decision"])
        self.assertIn("invalid_or_unknown_validity", decisions["events_invalid_idx"]["reasons"])

    def test_only_complete_zero_scan_evidence_can_reach_manual_review(self) -> None:
        report = self.review_fixture("protected-and-reviewable.json")
        decisions = self.decisions_by_name(report)

        self.assertEqual([], report["global_gate_failures"])
        self.assertEqual("needs_review", decisions["orders_zero_scan_idx"]["decision"])
        self.assertEqual(
            ["zero_idx_scan_after_complete_review_gates"],
            decisions["orders_zero_scan_idx"]["reasons"],
        )
        self.assertEqual("keep", decisions["events_used_idx"]["decision"])
        self.assertEqual(["nonzero_idx_scan"], decisions["events_used_idx"]["reasons"])
        self.assertEqual(0, report["automatic_removals"])
        self.assertFalse(report["ddl_emitted"])

    def test_unknown_statistics_reset_fails_closed(self) -> None:
        report = self.review_fixture("unknown-stats-reset.json")
        decision = self.decisions_by_name(report)["orders_zero_scan_idx"]

        self.assertIn("statistics_reset_missing_or_invalid", report["global_gate_failures"])
        self.assertEqual("keep", decision["decision"])
        self.assertIn(
            "gate:statistics_reset_missing_or_invalid",
            decision["reasons"],
        )
        self.assertEqual(0, report["summary"]["needs_review"])

    def test_analyzer_imports_no_database_network_or_subprocess_modules(self) -> None:
        tree = ast.parse(SCRIPT_PATH.read_text(encoding="utf-8"))
        imported_modules = set()
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                imported_modules.update(alias.name.split(".")[0] for alias in node.names)
            elif isinstance(node, ast.ImportFrom) and node.module:
                imported_modules.add(node.module.split(".")[0])

        forbidden = {
            "asyncpg",
            "http",
            "psycopg",
            "psycopg2",
            "requests",
            "socket",
            "sqlalchemy",
            "subprocess",
            "urllib",
        }
        self.assertTrue(forbidden.isdisjoint(imported_modules))

    def test_cli_writes_static_bounded_select_template_without_database_execution(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            template_path = Path(directory) / "catalog.sql"
            exit_code = review_unused_indexes.main(
                ["--emit-read-only-query-template", str(template_path)]
            )
            template = template_path.read_text(encoding="utf-8")

        self.assertEqual(0, exit_code)
        self.assertIn("SELECT", template)
        self.assertGreaterEqual(template.count("LIMIT 1000"), 4)
        self.assertNotIn("DROP INDEX", template.upper())
        self.assertNotIn("CREATE INDEX", template.upper())
        self.assertNotIn("ALTER INDEX", template.upper())


if __name__ == "__main__":
    unittest.main(verbosity=2)
