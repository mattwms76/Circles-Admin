#!/usr/bin/env python3
# Author: Grok
"""Rehearse prepared DB-OPS-04 constraint validation only in disposable PostgreSQL 17.

This program accepts no DSN and strips inherited database/provider/signing environment
variables. It binds PostgreSQL only to a private Unix socket and removes every fixture
cluster in finally. It never changes a production database.
"""
from __future__ import annotations

import argparse
import copy
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any, Iterable

REPO = Path(__file__).resolve().parents[1]
SOURCE_FIXTURE = REPO / "fixtures" / "circles-current-schema.sql"
PREPARED_SQL = (
    REPO / "integration" / "prepared-security-20261027" / "006_validate_source_constraints.sql"
)
INSTALLER = REPO / "integration" / "circles-admin-security-install.sql"
INSTALLER_SHA256 = "db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5"
TARGETS = {
    "circles_home_pinned_post_id_fkey",
    "circles_home_pinned_post_id_positive_check",
    "circles_home_rules_check",
    "circles_home_welcome_message_check",
    "conversations_kind_target_check",
    "follows_not_self_check",
    "messages_client_message_id_check",
    "messages_content_check",
    "profiles_onboarding_completion_check",
    "profiles_onboarding_interests_check",
    "profiles_onboarding_step_check",
}
DEFAULT_PG17_CANDIDATES = (
    Path("/home/ubuntu/.cache/circles-security-pg17/root/usr/lib/postgresql/17/bin"),
    Path("/home/ubuntu/.cache/circles-pg17/root/usr/lib/postgresql/17/bin"),
)
DEFAULT_PRIVATE_FIXTURE = Path(
    "/home/ubuntu/audits/circles-security-fixes-20261027/evidence/"
    "constraint-validation-synthetic-fixture.sql"
)
CLEAN_ENV = {
    "HOME": str(Path.home()),
    "PATH": "/usr/local/bin:/usr/bin:/bin",
    "LANG": "C.UTF-8",
    "LC_ALL": "C.UTF-8",
    "TZ": "UTC",
    "CI": "1",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        required=True,
        help="New, empty private evidence directory outside the repository",
    )
    parser.add_argument(
        "--postgres-bin",
        help="PostgreSQL 17 server bin directory; defaults to approved local PG17 cache candidates",
    )
    parser.add_argument(
        "--psql-bin",
        default="/usr/lib/postgresql/16/bin/psql",
        help="Local protocol client. PostgreSQL 16+ client is sufficient for the isolated PG17 server.",
    )
    parser.add_argument(
        "--psql-libdir",
        help="optional private libpq directory for the supplied client; no other environment is forwarded",
    )
    parser.add_argument(
        "--fixture",
        default=str(DEFAULT_PRIVATE_FIXTURE),
        help="Absolute private synthetic fixture SQL path",
    )
    return parser.parse_args()


def choose_pg17_bin(explicit: str | None) -> Path:
    candidates = (Path(explicit).expanduser(),) if explicit else DEFAULT_PG17_CANDIDATES
    for candidate in candidates:
        postgres = candidate / "postgres"
        initdb = candidate / "initdb"
        pg_ctl = candidate / "pg_ctl"
        if all(path.is_file() and os.access(path, os.X_OK) for path in (postgres, initdb, pg_ctl)):
            result = subprocess.run(
                [str(postgres), "--version"],
                text=True,
                capture_output=True,
                env=CLEAN_ENV,
                timeout=20,
            )
            if result.returncode == 0 and "PostgreSQL) 17." in result.stdout:
                return candidate.resolve()
    raise RuntimeError("A working PostgreSQL 17 server bin directory is required for this rehearsal")


def require_private_output(path_text: str) -> Path:
    path = Path(path_text).expanduser().resolve()
    if path == REPO or REPO in path.parents:
        raise RuntimeError("Evidence output must be outside the repository")
    if path.exists() and any(path.iterdir()):
        raise RuntimeError("Evidence output must be new or empty; existing evidence is never overwritten")
    path.mkdir(parents=True, exist_ok=True)
    return path


def require_private_fixture(path_text: str) -> Path:
    path = Path(path_text).expanduser().resolve()
    if path == REPO or REPO in path.parents:
        raise RuntimeError("The synthetic fixture must remain outside the repository")
    if not path.is_file():
        raise RuntimeError("The required private synthetic fixture is unavailable")
    return path


class DisposableCluster:
    def __init__(self, postgres_bin: Path, psql_bin: Path, label: str):
        self.postgres_bin = postgres_bin
        self.psql_bin = psql_bin
        self.label = label
        self.root = Path(tempfile.mkdtemp(prefix=f"circles-constraint-{label}.", dir="/tmp"))
        self.data = self.root / "data"
        self.socket = self.root / "socket"
        self.port = "55479"
        self.started = False

    def run(self, command: Iterable[Path | str], *, timeout: int = 180, ok: bool = True) -> subprocess.CompletedProcess[str]:
        result = subprocess.run(
            [str(item) for item in command],
            text=True,
            capture_output=True,
            env=CLEAN_ENV,
            timeout=timeout,
        )
        if ok and result.returncode != 0:
            raise RuntimeError(
                f"Local synthetic command failed ({Path(str(command.__iter__().__next__())).name}); "
                f"exit={result.returncode}"
            )
        return result

    def start(self) -> None:
        self.socket.mkdir(mode=0o700)
        self.run(
            [
                self.postgres_bin / "initdb",
                "-D",
                self.data,
                "-U",
                "postgres",
                "--auth=trust",
                "--no-locale",
                "--encoding=UTF8",
            ]
        )
        self.run(
            [
                self.postgres_bin / "pg_ctl",
                "-D",
                self.data,
                "-l",
                self.root / "server.log",
                "-o",
                f"-k {self.socket} -p {self.port} -c listen_addresses=",
                "start",
            ]
        )
        self.started = True
        listener = self.scalar("SHOW listen_addresses;")
        if listener != "":
            raise RuntimeError("Disposable fixture unexpectedly enabled a TCP listener")

    def psql(
        self,
        *,
        sql: str | None = None,
        file: Path | None = None,
        ok: bool = True,
        tuples_only: bool = False,
    ) -> subprocess.CompletedProcess[str]:
        if (sql is None) == (file is None):
            raise ValueError("Pass exactly one of sql or file")
        command: list[Path | str] = [
            self.psql_bin,
            "-X",
            "-h",
            self.socket,
            "-p",
            self.port,
            "-U",
            "postgres",
            "-d",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
            "-q",
        ]
        if tuples_only:
            command.extend(["-A", "-t"])
        if file is not None:
            command.extend(["-f", file])
        else:
            command.extend(["-c", sql or ""])
        return self.run(command, ok=ok)

    def scalar(self, sql: str) -> str:
        result = self.psql(sql=sql, tuples_only=True)
        return result.stdout.strip()

    def json_query(self, sql: str) -> Any:
        payload = self.scalar(sql)
        return json.loads(payload or "null")

    def stop_and_remove(self) -> bool:
        stop_ok = True
        if self.started:
            stopped = self.run(
                [self.postgres_bin / "pg_ctl", "-D", self.data, "-m", "immediate", "stop"],
                ok=False,
            )
            stop_ok = stopped.returncode == 0
        shutil.rmtree(self.root, ignore_errors=True)
        return stop_ok and not self.root.exists()


def load_fixture(cluster: DisposableCluster, fixture: Path) -> None:
    cluster.psql(sql="CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;")
    cluster.psql(file=SOURCE_FIXTURE)
    cluster.psql(file=fixture)


def target_states(cluster: DisposableCluster) -> list[dict[str, Any]]:
    return cluster.json_query(
        """
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'table', c.relname,
          'name', con.conname,
          'validated', con.convalidated
        ) ORDER BY c.relname, con.conname), '[]'::jsonb)
        FROM pg_catalog.pg_constraint AS con
        JOIN pg_catalog.pg_class AS c ON c.oid = con.conrelid
        JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'circles_app'
          AND con.conname IN (
            'circles_home_pinned_post_id_fkey',
            'circles_home_pinned_post_id_positive_check',
            'circles_home_rules_check',
            'circles_home_welcome_message_check',
            'conversations_kind_target_check',
            'follows_not_self_check',
            'messages_client_message_id_check',
            'messages_content_check',
            'profiles_onboarding_completion_check',
            'profiles_onboarding_interests_check',
            'profiles_onboarding_step_check'
          )
        """
    )


def constraints_snapshot(cluster: DisposableCluster) -> list[dict[str, Any]]:
    return cluster.json_query(
        """
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'table', c.relname,
          'name', con.conname,
          'type', con.contype::text,
          'validated', con.convalidated,
          'definition', pg_catalog.pg_get_constraintdef(con.oid, false),
          'deferrable', con.condeferrable,
          'deferred', con.condeferred,
          'local', con.conislocal,
          'inherit_count', con.coninhcount,
          'no_inherit', con.connoinherit,
          'parent_oid', con.conparentid::text,
          'reference_oid', con.confrelid::text,
          'update_action', con.confupdtype::text,
          'delete_action', con.confdeltype::text,
          'match_type', con.confmatchtype::text
        ) ORDER BY c.relname, con.conname), '[]'::jsonb)
        FROM pg_catalog.pg_constraint AS con
        JOIN pg_catalog.pg_class AS c ON c.oid = con.conrelid
        JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'circles_app'
        """
    )


def relation_security_snapshot(cluster: DisposableCluster) -> list[dict[str, Any]]:
    return cluster.json_query(
        """
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'table', c.relname,
          'owner_oid', c.relowner::text,
          'acl', c.relacl::text,
          'rls', c.relrowsecurity,
          'force_rls', c.relforcerowsecurity,
          'kind', c.relkind::text
        ) ORDER BY c.relname), '[]'::jsonb)
        FROM pg_catalog.pg_class AS c
        JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
        WHERE n.nspname = 'circles_app' AND c.relkind = 'r'
        """
    )


def column_snapshot(cluster: DisposableCluster) -> list[dict[str, Any]]:
    return cluster.json_query(
        """
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
          'table', c.relname,
          'attnum', a.attnum,
          'name', a.attname,
          'type', a.atttypid::regtype::text,
          'typmod', a.atttypmod,
          'not_null', a.attnotnull,
          'identity', a.attidentity,
          'generated', a.attgenerated,
          'default', pg_catalog.pg_get_expr(d.adbin, d.adrelid),
          'acl', a.attacl::text
        ) ORDER BY c.relname, a.attnum), '[]'::jsonb)
        FROM pg_catalog.pg_attribute AS a
        JOIN pg_catalog.pg_class AS c ON c.oid = a.attrelid
        JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
        LEFT JOIN pg_catalog.pg_attrdef AS d
          ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE n.nspname = 'circles_app'
          AND c.relkind = 'r'
          AND a.attnum > 0
          AND NOT a.attisdropped
        """
    )


def grant_snapshot(cluster: DisposableCluster) -> dict[str, Any]:
    return cluster.json_query(
        """
        SELECT jsonb_build_object(
          'schema_acl', n.nspacl::text,
          'table_acl', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object('table', c.relname, 'acl', c.relacl::text) ORDER BY c.relname), '[]'::jsonb)
            FROM pg_catalog.pg_class AS c
            WHERE c.relnamespace = n.oid AND c.relkind = 'r'
          ),
          'column_acl', (
            SELECT COALESCE(jsonb_agg(jsonb_build_object('table', c.relname, 'column', a.attname, 'acl', a.attacl::text) ORDER BY c.relname, a.attnum), '[]'::jsonb)
            FROM pg_catalog.pg_attribute AS a
            JOIN pg_catalog.pg_class AS c ON c.oid = a.attrelid
            WHERE c.relnamespace = n.oid
              AND c.relkind = 'r'
              AND a.attnum > 0
              AND NOT a.attisdropped
          )
        )
        FROM pg_catalog.pg_namespace AS n
        WHERE n.nspname = 'circles_app'
        """
    )


def require_all_states(states: list[dict[str, Any]], expected_validated: bool, label: str) -> None:
    names = {row["name"] for row in states}
    if names != TARGETS or len(states) != 11:
        raise AssertionError(f"{label}: expected exactly the eleven named targets")
    if any(row["validated"] is not expected_validated for row in states):
        raise AssertionError(f"{label}: convalidated state differs")


def expect_failure(
    cluster: DisposableCluster,
    *,
    label: str,
    expected_fragment: str,
    sql: str | None = None,
    file: Path | None = None,
) -> None:
    result = cluster.psql(sql=sql, file=file, ok=False)
    diagnostic = result.stdout + result.stderr
    if result.returncode == 0 or expected_fragment not in diagnostic:
        raise AssertionError(f"{label}: expected failure diagnostic {expected_fragment!r}")


def expected_successor_constraints(before: list[dict[str, Any]]) -> list[dict[str, Any]]:
    expected = copy.deepcopy(before)
    for row in expected:
        if row["name"] in TARGETS:
            if row["validated"] is not False:
                raise AssertionError("fixture target was not NOT VALID before the successful rehearsal")
            row["validated"] = True
            row["definition"] = re.sub(r" NOT VALID$", "", row["definition"])
    return expected


def assert_future_write_enforcement(cluster: DisposableCluster) -> None:
    checks = (
        (
            "future write rejects missing pinned post FK",
            "circles_home_pinned_post_id_fkey",
            """INSERT INTO circles_app.circles (id, \"ownerId\", name, description, category, privacy, \"pinnedPostId\")
                 VALUES (901, 1, 'Synthetic FK reject', 'Synthetic', 'Testing', 'private', 999999);""",
        ),
        (
            "future write rejects non-positive pinned post",
            "circles_home_pinned_post_id_positive_check",
            """INSERT INTO circles_app.posts (id, \"authorId\", \"circleId\", text, \"mediaType\")
                 VALUES (-1, 1, 10, 'Synthetic negative key parent', 'text');
               INSERT INTO circles_app.circles (id, \"ownerId\", name, description, category, privacy, \"pinnedPostId\")
                 VALUES (902, 1, 'Synthetic positive reject', 'Synthetic', 'Testing', 'private', -1);""",
        ),
        (
            "future write rejects non-array rules",
            "circles_home_rules_check",
            """INSERT INTO circles_app.circles (id, \"ownerId\", name, description, category, privacy, rules)
                 VALUES (903, 1, 'Synthetic rules reject', 'Synthetic', 'Testing', 'private', '{}'::jsonb);""",
        ),
        (
            "future write rejects overlong welcome message",
            "circles_home_welcome_message_check",
            """INSERT INTO circles_app.circles (id, \"ownerId\", name, description, category, privacy, \"welcomeMessage\")
                 VALUES (904, 1, 'Synthetic welcome reject', 'Synthetic', 'Testing', 'private', repeat('x', 2001));""",
        ),
        (
            "future write rejects malformed conversation target shape",
            "conversations_kind_target_check",
            """INSERT INTO circles_app.conversations (id, kind, \"directKey\", \"circleId\")
                 VALUES (901, 'direct', NULL, NULL);""",
        ),
        (
            "future write rejects self-follow",
            "follows_not_self_check",
            """INSERT INTO circles_app.follows (id, \"followerId\", \"followingId\") VALUES (901, 1, 1);""",
        ),
        (
            "future write rejects malformed client message id",
            "messages_client_message_id_check",
            """INSERT INTO circles_app.messages (id, \"conversationId\", \"authorId\", text, \"clientMessageId\")
                 VALUES (901, 20, 1, 'Synthetic valid content', 'short');""",
        ),
        (
            "future write rejects empty message without media",
            "messages_content_check",
            """INSERT INTO circles_app.messages (id, \"conversationId\", \"authorId\", text, media)
                 VALUES (902, 20, 1, '', NULL);""",
        ),
        (
            "future write rejects complete onboarding without completion time",
            "profiles_onboarding_completion_check",
            """INSERT INTO circles_app.profiles (id, \"userId\", name, handle, bio, avatar, interests, \"onboardingStep\", \"onboardingCompletedAt\")
                 VALUES (901, 2, 'Synthetic profile', 'synthetic_completion', 'Synthetic', '', '[]'::jsonb, 'complete', NULL);""",
        ),
        (
            "future write rejects unknown onboarding interest",
            "profiles_onboarding_interests_check",
            """INSERT INTO circles_app.profiles (id, \"userId\", name, handle, bio, avatar, interests, \"onboardingStep\", \"onboardingCompletedAt\")
                 VALUES (902, 2, 'Synthetic profile', 'synthetic_interest', 'Synthetic', '', '[\"unknown-interest\"]'::jsonb, 'interests', NULL);""",
        ),
        (
            "future write rejects unknown onboarding step",
            "profiles_onboarding_step_check",
            """INSERT INTO circles_app.profiles (id, \"userId\", name, handle, bio, avatar, interests, \"onboardingStep\", \"onboardingCompletedAt\")
                 VALUES (903, 2, 'Synthetic profile', 'synthetic_step', 'Synthetic', '', '[]'::jsonb, 'not-a-step', NULL);""",
        ),
    )
    for label, constraint_name, sql in checks:
        expect_failure(cluster, label=label, expected_fragment=constraint_name, sql=sql)
        record_check(label)


CHECKS: list[str] = []


def record_check(label: str) -> None:
    CHECKS.append(label)
    print(f"PASS {label}", flush=True)


def run_valid_historical_pass(cluster: DisposableCluster) -> None:
    before_constraints = constraints_snapshot(cluster)
    before_relations = relation_security_snapshot(cluster)
    before_columns = column_snapshot(cluster)
    before_grants = grant_snapshot(cluster)
    require_all_states(target_states(cluster), False, "valid historical fixture before validation")
    record_check("all eleven accepted source constraints begin NOT VALID")
    assert_future_write_enforcement(cluster)
    cluster.psql(file=PREPARED_SQL)
    after_constraints = constraints_snapshot(cluster)
    require_all_states(target_states(cluster), True, "valid historical fixture after validation")
    if after_constraints != expected_successor_constraints(before_constraints):
        raise AssertionError("successful validation changed constraint metadata beyond the expected validation flag")
    record_check("valid historical fixture validates exactly the eleven enumerated constraints")
    if relation_security_snapshot(cluster) != before_relations:
        raise AssertionError("successful validation changed table identity, RLS flags, or relation ACLs")
    if column_snapshot(cluster) != before_columns:
        raise AssertionError("successful validation changed source columns or column ACLs")
    if grant_snapshot(cluster) != before_grants:
        raise AssertionError("successful validation changed schema/table/column grants")
    record_check("successful validation preserves FK definitions, columns, RLS flags, and grants")


def run_invalid_historical_rollback(cluster: DisposableCluster) -> None:
    cluster.psql(
        sql="""
        INSERT INTO circles_app."conversationParticipants" (id, "conversationId", "userId")
          VALUES (990, 20, 1);
        ALTER TABLE circles_app.messages DROP CONSTRAINT messages_content_check;
        INSERT INTO circles_app.messages (id, "conversationId", "authorId", text, media)
          VALUES (990, 20, 1, '', NULL);
        ALTER TABLE circles_app.messages
          ADD CONSTRAINT messages_content_check
          CHECK (btrim(text) <> ''::text OR media IS NOT NULL) NOT VALID;
        """
    )
    before_constraints = constraints_snapshot(cluster)
    before_relations = relation_security_snapshot(cluster)
    before_columns = column_snapshot(cluster)
    before_grants = grant_snapshot(cluster)
    require_all_states(target_states(cluster), False, "invalid historical fixture before validation")
    expect_failure(
        cluster,
        label="invalid historical message causes validation failure",
        expected_fragment="messages_content_check",
        file=PREPARED_SQL,
    )
    require_all_states(target_states(cluster), False, "invalid historical fixture after failed validation")
    if constraints_snapshot(cluster) != before_constraints:
        raise AssertionError("failed validation did not roll back all preceding constraint validations")
    if relation_security_snapshot(cluster) != before_relations:
        raise AssertionError("failed validation changed relation metadata")
    if column_snapshot(cluster) != before_columns or grant_snapshot(cluster) != before_grants:
        raise AssertionError("failed validation changed columns or grants")
    record_check("invalid historical row aborts atomically and leaves all eleven constraints NOT VALID")


def run_definition_drift_rejection(cluster: DisposableCluster) -> None:
    cluster.psql(
        sql="""
        ALTER TABLE circles_app.messages DROP CONSTRAINT messages_content_check;
        ALTER TABLE circles_app.messages
          ADD CONSTRAINT messages_content_check CHECK (text IS NOT NULL) NOT VALID;
        """
    )
    expect_failure(
        cluster,
        label="definition drift is rejected before validation",
        expected_fragment="identity/definition guard failed",
        file=PREPARED_SQL,
    )
    require_all_states(target_states(cluster), False, "definition drift fixture after guard rejection")
    record_check("definition drift is rejected before any target validation")


def run_unknown_collision_rejection(cluster: DisposableCluster) -> None:
    cluster.psql(
        sql="""
        ALTER TABLE circles_app.posts
          ADD CONSTRAINT messages_content_check CHECK (text IS NOT NULL) NOT VALID;
        """
    )
    expect_failure(
        cluster,
        label="unknown same-name constraint is rejected before validation",
        expected_fragment="target identity guard found",
        file=PREPARED_SQL,
    )
    states = target_states(cluster)
    guarded_source_states = [
        state
        for state in states
        if not (
            state["table"] == "posts"
            and state["name"] == "messages_content_check"
        )
    ]
    require_all_states(
        guarded_source_states,
        False,
        "unknown collision fixture after guard rejection",
    )
    if not any(
        state["table"] == "posts" and state["name"] == "messages_content_check"
        for state in states
    ):
        raise AssertionError("unknown same-name constraint fixture was not present")
    record_check("unknown same-name constraint collision is rejected before any target validation")


def main() -> int:
    args = parse_args()
    output = require_private_output(args.output)
    fixture = require_private_fixture(args.fixture)
    if args.psql_libdir:
        psql_libdir = Path(args.psql_libdir).expanduser().resolve()
        if not psql_libdir.is_dir() or not (psql_libdir / "libpq.so.5").is_file():
            raise RuntimeError("--psql-libdir must contain the private libpq.so.5 fixture library")
        CLEAN_ENV["LD_LIBRARY_PATH"] = str(psql_libdir)
    postgres_bin = choose_pg17_bin(args.postgres_bin)
    psql_bin = Path(args.psql_bin).expanduser().resolve()
    if not (psql_bin.is_file() and os.access(psql_bin, os.X_OK)):
        raise RuntimeError("A local psql protocol client is required")
    if not (SOURCE_FIXTURE.is_file() and PREPARED_SQL.is_file() and INSTALLER.is_file()):
        raise RuntimeError("Required source fixture or prepared artifact is unavailable")
    if hashlib.sha256(INSTALLER.read_bytes()).hexdigest() != INSTALLER_SHA256:
        raise RuntimeError("Immutable approved installer SHA-256 differs; refusing rehearsal")

    server_version = subprocess.run(
        [str(postgres_bin / "postgres"), "--version"],
        text=True,
        capture_output=True,
        env=CLEAN_ENV,
        timeout=20,
        check=True,
    ).stdout.strip()
    client_version = subprocess.run(
        [str(psql_bin), "--version"],
        text=True,
        capture_output=True,
        env=CLEAN_ENV,
        timeout=20,
        check=True,
    ).stdout.strip()

    clusters: list[DisposableCluster] = []
    cleanup_complete = True
    result: dict[str, Any] = {
        "status": "failed",
        "scope": "credential-stripped, socket-only synthetic PostgreSQL fixture; no deployment DSN or production connection",
        "postgres_server": server_version,
        "psql_client": client_version,
        "postgres_bin": str(postgres_bin),
        "prepared_sql_sha256": hashlib.sha256(PREPARED_SQL.read_bytes()).hexdigest(),
        "private_fixture_sha256": hashlib.sha256(fixture.read_bytes()).hexdigest(),
        "immutable_installer_sha256": hashlib.sha256(INSTALLER.read_bytes()).hexdigest(),
        "production_connections": False,
        "production_changes": False,
        "runtime_secrets_read": False,
        "tcp_listener": False,
        "checks": CHECKS,
    }
    try:
        scenarios = (
            ("valid", run_valid_historical_pass),
            ("invalid", run_invalid_historical_rollback),
            ("definition-drift", run_definition_drift_rejection),
            ("unknown-collision", run_unknown_collision_rejection),
        )
        for label, scenario in scenarios:
            cluster = DisposableCluster(postgres_bin, psql_bin, label)
            clusters.append(cluster)
            cluster.start()
            load_fixture(cluster, fixture)
            if cluster.scalar("SHOW server_version_num;")[:2] != "17":
                raise RuntimeError("Fixture server is not PostgreSQL 17")
            scenario(cluster)
            cleanup_complete = cluster.stop_and_remove() and cleanup_complete
            clusters.remove(cluster)
            if not cleanup_complete:
                raise RuntimeError("Disposable fixture cleanup failed")
        result["status"] = "passed"
    except BaseException as error:  # Preserve the actual failure class but never echo environment values.
        result["error_type"] = type(error).__name__
        result["error"] = str(error)
    finally:
        for cluster in clusters:
            cleanup_complete = cluster.stop_and_remove() and cleanup_complete
        result["cleanup_complete"] = cleanup_complete
        result["executed_assertions"] = len(CHECKS)
        result["checks"] = CHECKS
        if not cleanup_complete:
            result["status"] = "failed"
        (output / "rehearsal-results.json").write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps({k: v for k, v in result.items() if k not in {"checks", "error"}}, sort_keys=True), flush=True)
    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(main())
