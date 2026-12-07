#!/usr/bin/env python3
# Author: Grok
"""Static contract test for the prepared DB-PERF-02 policy rehearsal.

This test never starts PostgreSQL or reads environment credentials. It verifies
that the prepared-only SQL and the disposable fixture harness retain their
bounded target, timeout, owner, replay, and evidence contracts.
"""
from __future__ import annotations

import ast
from pathlib import Path
import runpy
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
HARNESS = ROOT / "scripts/rehearse-security-policies.py"
PREPARED_SQL = ROOT / "integration/prepared-maintenance-20261027/003_consolidate_duplicate_rls.sql"


def require(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def main() -> int:
    harness_source = HARNESS.read_text(encoding="utf-8")
    sql = PREPARED_SQL.read_text(encoding="utf-8")
    ast.parse(harness_source, filename=str(HARNESS))
    module = runpy.run_path(str(HARNESS))

    pairs = module["POLICY_PAIRS"]
    retirements = module["TARGET_RETIREMENTS"]
    relations = module["TARGET_RELATIONS"]
    require(len(pairs) == 12, "the rehearsal must enumerate exactly twelve policy pairs")
    require(len(retirements) == 12, "the rehearsal must enumerate exactly twelve retirement identities")
    require(len(relations) == 11, "the rehearsal must lock exactly eleven touched relations")
    require(module["PREPARED_OWNER_ROLE"] == "postgres", "prepared owner invariant must be postgres")
    require(
        module["APPROVED_INSTALLER_SHA256"] == "db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5",
        "approved installer checksum must remain pinned",
    )
    require("DATABASE_URL" not in harness_source and "SUPABASE" not in harness_source, "harness must not accept runtime connection settings")
    require("listen_addresses= -c unix_socket_permissions=0700" in harness_source, "fixture must remain private Unix-socket only")
    require("PostgreSQL 17 is required; refusing another major version" in harness_source, "harness must reject non-PG17 servers")
    require("policy-before.json" in harness_source and "policy-after.json" in harness_source and "policy-expected-after.json" in harness_source, "harness must capture before, after, and expected policy snapshots")
    require("predicate-guard failure rolls back without policy retirement" in harness_source, "harness must prove predicate-guard rollback")
    require("prepared policy consolidation replays safely" in harness_source, "harness must prove replay safety")
    require("private binding seal is unchanged" in harness_source, "harness must preserve private binding sealing")

    required_sql_fragments = (
        "-- PREPARED-ONLY / NOT APPLIED",
        "DO $pg17_version_preflight$",
        "server_version_num must be >= 170000 and < 180000.",
        "SET LOCAL lock_timeout = '5s';",
        "SET LOCAL statement_timeout = '30s';",
        "v_expected_owner_role_oid",
        "WHERE r.rolname = 'postgres';",
        "'owner_oid', c.relowner",
        "retirement candidate count exceeds the approved twelve-policy scope",
        "post-drop policy snapshot differs from BEFORE snapshot minus only approved retirement rows",
        "COMMIT;",
    )
    for fragment in required_sql_fragments:
        require(fragment in sql, f"prepared SQL is missing required contract fragment: {fragment}")

    version_preflight_end = sql.index("$pg17_version_preflight$;")
    first_relation_lock = sql.index("LOCK TABLE ONLY circles_admin.audit")
    require(
        version_preflight_end < first_relation_lock,
        "PostgreSQL 17 preflight must complete before any relation lock or policy DDL",
    )

    lock_lines = [line.strip() for line in sql.splitlines() if line.strip().startswith("LOCK TABLE ONLY")]
    expected_lock_order = (
        "circles_admin.audit",
        "circles_app.circles",
        "circles_app.comments",
        'circles_app."liveViewers"',
        "circles_app.memberships",
        "circles_app.posts",
        "circles_app.profiles",
        "circles_app.reactions",
        "circles_app.reports",
        "circles_app.streams",
        "circles_app.users",
    )
    require(
        lock_lines == [f"LOCK TABLE ONLY {relation} IN ACCESS EXCLUSIVE MODE;" for relation in expected_lock_order],
        "prepared SQL relation locks must retain the documented deterministic order",
    )
    require("DROP POLICY IF EXISTS" not in sql, "prepared SQL must not silently ignore a present retirement policy")

    help_result = subprocess.run(
        [sys.executable, str(HARNESS), "--help"],
        text=True,
        capture_output=True,
        check=False,
        timeout=30,
    )
    require(help_result.returncode == 0, "harness help must be available without a database")
    print("PASS static policy consolidation contract: 12 pairs, 11 locks, PG17/private-fixture boundaries, owner guard, and replay/rollback evidence hooks")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
