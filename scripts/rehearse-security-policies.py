#!/usr/bin/env python3
# Author: Grok
"""Rehearse prepared RLS consolidation on a fresh local PostgreSQL 17 fixture.

This tool never accepts a DSN or production credentials. It starts a short-lived
cluster bound only to a private Unix socket, loads the immutable approved bundle,
and runs the prepared-only 003 policy consolidation. Evidence is written only to
a new private directory outside the repository.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from typing import Any, Iterable

APPROVED_INSTALLER_SHA256 = "db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5"
PREPARED_OWNER_ROLE = "postgres"
FIXTURE_PORT = "55447"
SAFE_ENV = {
    "HOME": str(Path.home()),
    "PATH": "/usr/local/bin:/usr/bin:/bin",
    "LANG": "C.UTF-8",
    "LC_ALL": "C.UTF-8",
    "CI": "1",
}


@dataclass(frozen=True)
class PolicyPair:
    schema: str
    table: str
    canonical: str
    retired: str
    command: str


POLICY_PAIRS = (
    PolicyPair("circles_app", "circles", "circles_admin_parity_read_circles", "circles_admin_read_circles", "SELECT"),
    PolicyPair("circles_app", "comments", "circles_admin_parity_read_comments", "circles_admin_read_comments", "SELECT"),
    PolicyPair("circles_app", "liveViewers", "circles_admin_parity_read_liveviewers", "circles_admin_read_liveviewers", "SELECT"),
    PolicyPair("circles_app", "memberships", "circles_admin_parity_read_memberships", "circles_admin_read_memberships", "SELECT"),
    PolicyPair("circles_app", "posts", "circles_admin_parity_read_posts", "circles_admin_read_posts", "SELECT"),
    PolicyPair("circles_app", "profiles", "circles_admin_parity_read_profiles", "circles_admin_read_profiles", "SELECT"),
    PolicyPair("circles_app", "reactions", "circles_admin_parity_read_reactions", "circles_admin_read_reactions", "SELECT"),
    PolicyPair("circles_app", "reports", "circles_admin_parity_read_reports", "circles_admin_read_reports", "SELECT"),
    PolicyPair("circles_app", "streams", "circles_admin_parity_read_streams", "circles_admin_read_streams", "SELECT"),
    PolicyPair("circles_app", "users", "circles_admin_parity_read_users", "circles_admin_read_users", "SELECT"),
    PolicyPair("circles_admin", "audit", "circles_admin_runtime_audit_select", "circles_admin_parity_audit_read", "SELECT"),
    PolicyPair("circles_admin", "audit", "circles_admin_runtime_audit_insert", "circles_admin_parity_audit_append", "INSERT"),
)
TARGET_RELATIONS = tuple(sorted({(pair.schema, pair.table) for pair in POLICY_PAIRS}))
TARGET_RETIREMENTS = {(pair.schema, pair.table, pair.retired) for pair in POLICY_PAIRS}
PRIVATE_BINDINGS = ("auth_subjects", "supabase_sessions")


class RehearsalFailure(RuntimeError):
    """A deterministic fixture assertion or local command failed."""


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output",
        required=True,
        help="new, empty private evidence directory outside the repository",
    )
    parser.add_argument(
        "--postgres-bin",
        default="/home/ubuntu/.cache/circles-security-pg17/usr/lib/postgresql/17/bin",
        help="directory containing PostgreSQL 17 initdb, pg_ctl, postgres, and psql",
    )
    parser.add_argument(
        "--psql-bin",
        help="optional local protocol client; records its version separately from the required PG17 server",
    )
    parser.add_argument(
        "--pg17-libdir",
        help="optional private libpq directory for a matching PG17 psql client; no other environment is forwarded",
    )
    return parser.parse_args()


def command(
    argv: Iterable[Path | str],
    *,
    input_text: str | None = None,
    allowed: tuple[int, ...] = (0,),
    timeout: int = 120,
) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(
        [str(part) for part in argv],
        input=input_text,
        text=True,
        capture_output=True,
        env=SAFE_ENV,
        timeout=timeout,
        check=False,
    )
    if result.returncode not in allowed:
        raise RehearsalFailure("local fixture command failed")
    return result


def ensure_pg17(bin_dir: Path, explicit_psql: Path | None) -> dict[str, Path]:
    binaries = {name: bin_dir / name for name in ("initdb", "pg_ctl", "postgres")}
    for name, binary in binaries.items():
        if not binary.is_file() or not os.access(binary, os.X_OK):
            raise RehearsalFailure(f"missing executable PostgreSQL 17 fixture binary: {name}")
    version = command([binaries["postgres"], "--version"]).stdout.strip()
    if not re.search(r"PostgreSQL\)?\s+17(?:\.\d+)?(?:\s|$)", version):
        raise RehearsalFailure("PostgreSQL 17 is required; refusing another major version")
    candidates = [explicit_psql] if explicit_psql is not None else [bin_dir / "psql"]
    if explicit_psql is None:
        fallback = shutil.which("psql", path=SAFE_ENV["PATH"])
        if fallback is not None:
            candidates.append(Path(fallback))
    for candidate in candidates:
        if candidate is None or not candidate.is_file() or not os.access(candidate, os.X_OK):
            continue
        probe = subprocess.run(
            [str(candidate), "--version"],
            text=True,
            capture_output=True,
            env=SAFE_ENV,
            timeout=30,
            check=False,
        )
        if probe.returncode == 0:
            binaries["psql"] = candidate
            break
    if "psql" not in binaries:
        raise RehearsalFailure("no local protocol-compatible psql client is available")
    return binaries


def ensure_private_output(repo: Path, output: Path) -> None:
    if output == repo or repo in output.parents:
        raise RehearsalFailure("evidence directory must remain outside the repository")
    if output.exists() and any(output.iterdir()):
        raise RehearsalFailure("evidence directory must be new or empty")
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(output, 0o700)


def write_json(output: Path, name: str, value: Any) -> None:
    (output / name).write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")


def policy_key(row: dict[str, Any]) -> tuple[str, str, str]:
    return (row["schema"], row["table_name"], row["name"])


def policy_snapshot(psql: Any) -> list[dict[str, Any]]:
    rows = psql(
        """
        WITH policy_rows AS (
          SELECT n.nspname AS schema,
                 c.relname AS table_name,
                 p.oid AS policy_oid,
                 p.polname AS name,
                 p.polpermissive AS permissive,
                 CASE p.polcmd
                   WHEN 'r' THEN 'SELECT'
                   WHEN 'a' THEN 'INSERT'
                   WHEN 'w' THEN 'UPDATE'
                   WHEN 'd' THEN 'DELETE'
                   WHEN '*' THEN 'ALL'
                   ELSE p.polcmd::text
                 END AS command,
                 (
                   SELECT COALESCE(jsonb_agg(
                     CASE WHEN member_oid = 0::oid THEN 'PUBLIC'
                     ELSE pg_get_userbyid(member_oid)::text END
                     ORDER BY CASE WHEN member_oid = 0::oid THEN 'PUBLIC'
                     ELSE pg_get_userbyid(member_oid)::text END
                   ), '[]'::jsonb)
                   FROM unnest(p.polroles) AS role_list(member_oid)
                 ) AS roles,
                 pg_get_expr(p.polqual, p.polrelid, false) AS using_expression,
                 pg_get_expr(p.polwithcheck, p.polrelid, false) AS with_check_expression
            FROM pg_catalog.pg_policy AS p
            JOIN pg_catalog.pg_class AS c ON c.oid = p.polrelid
            JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
           WHERE n.nspname IN ('circles_app', 'circles_admin')
           ORDER BY n.nspname, c.relname, p.polname
           LIMIT 200
        )
        SELECT COALESCE(jsonb_agg(to_jsonb(policy_rows) ORDER BY schema, table_name, name), '[]'::jsonb)
          FROM policy_rows;
        """
    )
    if not isinstance(rows, list):
        raise RehearsalFailure("policy snapshot did not return a JSON array")
    return rows


def relation_security_snapshot(psql: Any) -> list[dict[str, Any]]:
    value_rows = ", ".join(
        f"('{schema}'::text, '{table}'::text)" for schema, table in TARGET_RELATIONS
    )
    rows = psql(
        f"""
        WITH targets(schema_name, table_name) AS (VALUES {value_rows}),
        catalog_rows AS (
          SELECT n.nspname AS schema,
                 c.relname AS table_name,
                 pg_get_userbyid(c.relowner)::text AS owner,
                 c.relacl::text AS relation_acl,
                 c.relrowsecurity AS row_security_enabled,
                 c.relforcerowsecurity AS force_row_security
            FROM targets AS t
            JOIN pg_catalog.pg_namespace AS n ON n.nspname = t.schema_name
            JOIN pg_catalog.pg_class AS c ON c.relnamespace = n.oid AND c.relname = t.table_name
           WHERE c.relkind IN ('r', 'p')
           ORDER BY n.nspname, c.relname
           LIMIT 11
        )
        SELECT COALESCE(jsonb_agg(to_jsonb(catalog_rows) ORDER BY schema, table_name), '[]'::jsonb)
          FROM catalog_rows;
        """
    )
    if len(rows) != len(TARGET_RELATIONS):
        raise RehearsalFailure("target relation snapshot is incomplete")
    return rows


def native_column_acl_snapshot(psql: Any) -> list[dict[str, Any]]:
    rows = psql(
        """
        WITH column_rows AS (
          SELECT n.nspname AS schema,
                 c.relname AS table_name,
                 a.attname AS column_name,
                 has_column_privilege('circles_admin_native_executor', c.oid, a.attnum, 'SELECT') AS native_select,
                 has_column_privilege('circles_admin_native_executor', c.oid, a.attnum, 'UPDATE') AS native_update
            FROM pg_catalog.pg_class AS c
            JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
            JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid
           WHERE n.nspname IN ('circles_app', 'circles_admin')
             AND c.relkind = 'r'
             AND a.attnum > 0
             AND NOT a.attisdropped
           ORDER BY n.nspname, c.relname, a.attnum
           LIMIT 500
        )
        SELECT COALESCE(jsonb_agg(to_jsonb(column_rows) ORDER BY schema, table_name, column_name), '[]'::jsonb)
          FROM column_rows;
        """
    )
    if not rows:
        raise RehearsalFailure("native executor column-ACL snapshot is empty")
    return rows


def private_binding_snapshot(psql: Any) -> list[dict[str, Any]]:
    rows = psql(
        """
        WITH target_roles(role_name) AS (
          VALUES ('anon'::name), ('authenticated'::name), ('circles_app_runtime'::name),
                 ('circles_admin_runtime'::name), ('circles_admin_native_executor'::name)
        ), binding_rows AS (
          SELECT c.relname AS table_name,
                 c.relrowsecurity AS row_security_enabled,
                 c.relforcerowsecurity AS force_row_security,
                 (SELECT count(*) FROM pg_catalog.pg_policy p WHERE p.polrelid = c.oid) AS policy_count,
                 COALESCE(jsonb_agg(jsonb_build_object(
                   'role', target_roles.role_name,
                   'select', has_table_privilege(target_roles.role_name, c.oid, 'SELECT'),
                   'insert', has_table_privilege(target_roles.role_name, c.oid, 'INSERT'),
                   'update', has_table_privilege(target_roles.role_name, c.oid, 'UPDATE'),
                   'delete', has_table_privilege(target_roles.role_name, c.oid, 'DELETE')
                 ) ORDER BY target_roles.role_name), '[]'::jsonb) AS role_access
            FROM pg_catalog.pg_class AS c
            JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
            CROSS JOIN target_roles
           WHERE n.nspname = 'circles_admin'
             AND c.relname IN ('auth_subjects', 'supabase_sessions')
           GROUP BY c.oid, c.relname, c.relrowsecurity, c.relforcerowsecurity
           ORDER BY c.relname
           LIMIT 2
        )
        SELECT COALESCE(jsonb_agg(to_jsonb(binding_rows) ORDER BY table_name), '[]'::jsonb)
          FROM binding_rows;
        """
    )
    if len(rows) != len(PRIVATE_BINDINGS):
        raise RehearsalFailure("private binding snapshot is incomplete")
    return rows


def assert_private_bindings_sealed(rows: list[dict[str, Any]]) -> None:
    if [row["table_name"] for row in rows] != list(PRIVATE_BINDINGS):
        raise RehearsalFailure("unexpected private binding inventory")
    for row in rows:
        if not row["row_security_enabled"] or not row["force_row_security"] or row["policy_count"] != 0:
            raise RehearsalFailure("private binding RLS seal changed")
        for access in row["role_access"]:
            if any(access[action] for action in ("select", "insert", "update", "delete")):
                raise RehearsalFailure("private binding direct access is unexpectedly granted")


def assert_pair_semantics(rows: list[dict[str, Any]], *, retired_may_be_absent: bool) -> None:
    lookup = {policy_key(row): row for row in rows}
    for pair in POLICY_PAIRS:
        canonical = lookup.get((pair.schema, pair.table, pair.canonical))
        retired = lookup.get((pair.schema, pair.table, pair.retired))
        if canonical is None:
            raise RehearsalFailure("canonical policy is missing")
        expected = {
            "permissive": True,
            "command": pair.command,
            "roles": ["circles_admin_runtime"],
        }
        if any(canonical[key] != value for key, value in expected.items()):
            raise RehearsalFailure("canonical policy attributes differ from the approved pair")
        if retired is None:
            if retired_may_be_absent:
                continue
            raise RehearsalFailure("retirement policy is missing before rehearsal")
        if any(
            canonical[key] != retired[key]
            for key in ("permissive", "command", "roles", "using_expression", "with_check_expression")
        ):
            raise RehearsalFailure("canonical and retirement policies are not exact semantic duplicates")


def assert_restrictive_contract(rows: list[dict[str, Any]]) -> None:
    denials = [
        row
        for row in rows
        if row["schema"] == "circles_app" and row["name"] == "circles_app_deny_anon_authenticated"
    ]
    if len(denials) != 27:
        raise RehearsalFailure("restrictive API-denial policy inventory changed")
    for row in denials:
        if not (
            row["permissive"] is False
            and row["command"] == "ALL"
            and row["roles"] == ["anon", "authenticated"]
            and row["using_expression"] == "false"
            and row["with_check_expression"] == "false"
        ):
            raise RehearsalFailure("restrictive API-denial policy semantics changed")
    lock_only = [
        row
        for row in rows
        if row["schema"] == "circles_app"
        and row["table_name"] == "users"
        and row["name"] == "circles_admin_native_users_lock_only"
    ]
    if len(lock_only) != 1:
        raise RehearsalFailure("native users lock-only policy is missing or duplicated")
    policy = lock_only[0]
    if not (
        policy["permissive"] is False
        and policy["command"] == "UPDATE"
        and policy["roles"] == ["circles_admin_native_executor"]
        and policy["using_expression"] == "true"
        and policy["with_check_expression"] == "false"
    ):
        raise RehearsalFailure("native users lock-only policy semantics changed")


def main() -> int:
    args = parse_args()
    repo = Path(__file__).resolve().parents[1]
    output = Path(args.output).expanduser().resolve()
    bin_dir = Path(args.postgres_bin).expanduser().resolve()
    if args.pg17_libdir:
        lib_dir = Path(args.pg17_libdir).expanduser().resolve()
        if not lib_dir.is_dir() or not (lib_dir / "libpq.so.5").is_file():
            raise RehearsalFailure("--pg17-libdir must contain the private libpq.so.5 fixture library")
        SAFE_ENV["LD_LIBRARY_PATH"] = str(lib_dir)
    explicit_psql = Path(args.psql_bin).expanduser().resolve() if args.psql_bin else None
    binaries = ensure_pg17(bin_dir, explicit_psql)
    ensure_private_output(repo, output)

    checks: list[str] = []
    cluster: Path | None = None
    started = False
    result: dict[str, Any] = {
        "component": "policy-consolidation",
        "finding": "DB-PERF-02",
        "status": "failed",
        "synthetic_fixture_only": True,
        "production_connections": False,
        "production_changes": False,
        "real_accounts_providers_or_credentials": False,
        "tcp_listener": False,
        "checks": checks,
    }
    stage = "initializing"

    def check(label: str, condition: bool) -> None:
        if not condition:
            raise RehearsalFailure(label)
        checks.append(label)

    try:
        stage = "verifying local inputs"
        installer = repo / "integration/circles-admin-security-install.sql"
        policy_sql = repo / "integration/prepared-maintenance-20261027/003_consolidate_duplicate_rls.sql"
        fixture_schema = repo / "fixtures/circles-current-schema.sql"
        fixture_auth = repo / "fixtures/supabase-auth.sql"
        if hashlib.sha256(installer.read_bytes()).hexdigest() != APPROVED_INSTALLER_SHA256:
            raise RehearsalFailure("immutable approved installer checksum differs")
        if not all(path.is_file() for path in (policy_sql, fixture_schema, fixture_auth)):
            raise RehearsalFailure("required local fixture or prepared SQL is absent")
        check("approved installer checksum is unchanged", True)
        check("prepared inventory contains exactly twelve distinct policy pairs", len(POLICY_PAIRS) == 12 and len(TARGET_RETIREMENTS) == 12)

        cluster = Path(tempfile.mkdtemp(prefix="circles-policy-rehearsal.", dir="/tmp"))
        os.chmod(cluster, 0o700)
        socket_dir = cluster / "socket"
        socket_dir.mkdir(mode=0o700)
        command([binaries["initdb"], "-D", cluster / "data", "-U", "fixture_superuser", "--auth=trust", "--no-locale", "--encoding=UTF8"])
        command([
            binaries["pg_ctl"], "-D", cluster / "data", "-l", cluster / "server.log",
            "-o", f"-k {socket_dir} -p {FIXTURE_PORT} -c listen_addresses= -c unix_socket_permissions=0700",
            "start",
        ])
        started = True

        def psql(
            sql: str | None = None,
            *,
            file: Path | None = None,
            role: str = "postgres",
            allowed: tuple[int, ...] = (0,),
        ) -> Any:
            argv: list[Path | str] = [
                binaries["psql"], "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1",
                "-h", socket_dir, "-p", FIXTURE_PORT, "-U", role, "-d", "postgres",
            ]
            if file is not None:
                argv.extend(("-f", file))
            else:
                argv.extend(("-c", sql or ""))
            completed = command(argv, allowed=allowed)
            if allowed == (0,):
                raw = completed.stdout.strip()
                if raw in ("t", "f"):
                    return raw == "t"
                if raw.startswith("[") or raw.startswith("{"):
                    return json.loads(raw)
                return raw
            return completed

        check("fixture has no TCP listener", psql("SHOW listen_addresses", role="fixture_superuser") == "")
        stage = "creating fixture roles"
        psql("CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;", role="fixture_superuser")
        psql("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;")
        stage = "loading synthetic baseline"
        psql(file=fixture_schema)
        psql(file=fixture_auth)
        stage = "loading immutable approved installer"
        psql(file=installer)
        stage = "creating fixture-only policy probes"
        psql("CREATE ROLE api_policy_probe LOGIN NOINHERIT; GRANT anon, authenticated TO api_policy_probe WITH SET TRUE, INHERIT FALSE;")
        psql("CREATE ROLE native_policy_probe LOGIN NOINHERIT; GRANT circles_admin_native_executor TO native_policy_probe WITH SET TRUE, INHERIT FALSE;")

        stage = "capturing baseline policy snapshot"
        before_policies = policy_snapshot(psql)
        stage = "capturing baseline relation-security snapshot"
        before_relations = relation_security_snapshot(psql)
        stage = "capturing baseline native-column ACL snapshot"
        before_columns = native_column_acl_snapshot(psql)
        stage = "capturing baseline private-binding snapshot"
        before_bindings = private_binding_snapshot(psql)
        write_json(output, "policy-before.json", before_policies)
        write_json(output, "relation-security-before.json", before_relations)
        write_json(output, "native-column-acl-before.json", before_columns)
        write_json(output, "private-bindings-before.json", before_bindings)

        check("baseline circles_app policy count is 96", sum(row["schema"] == "circles_app" for row in before_policies) == 96)
        check("baseline circles_admin policy count is 28", sum(row["schema"] == "circles_admin" for row in before_policies) == 28)
        check("all eleven target relations retain captured postgres ownership", all(row["owner"] == PREPARED_OWNER_ROLE for row in before_relations))
        assert_pair_semantics(before_policies, retired_may_be_absent=False)
        check("all twelve pairs start as exact permissive duplicates", True)
        assert_restrictive_contract(before_policies)
        check("restrictive API denial and native users lock-only contracts are exact", True)
        assert_private_bindings_sealed(before_bindings)
        check("private bindings are forced-RLS and direct-access sealed", True)

        # A mutated target predicate must fail before any DROP and roll the transaction back.
        stage = "testing target predicate rollback guard"
        psql("ALTER POLICY circles_admin_read_users ON circles_app.users USING (false);")
        mutated_snapshot = policy_snapshot(psql)
        failed = psql(file=policy_sql, allowed=(0, 1, 2, 3))
        check("unknown target-predicate mutation is rejected", failed.returncode != 0 and "pre-drop RLS policy guard failed" in failed.stderr)
        check("predicate-guard failure rolls back without policy retirement", policy_snapshot(psql) == mutated_snapshot)
        psql("ALTER POLICY circles_admin_read_users ON circles_app.users USING (true);")

        # The prepared successor must refuse a changed owner before it can drop a policy.
        stage = "testing exact owner rollback guard"
        psql("ALTER TABLE ONLY circles_app.users OWNER TO fixture_superuser;", role="fixture_superuser")
        owner_mutation_snapshot = policy_snapshot(psql)
        failed = psql(file=policy_sql, allowed=(0, 1, 2, 3))
        check("unexpected target owner is rejected", failed.returncode != 0 and "unexpected owner" in failed.stderr)
        check("owner-guard failure rolls back without policy retirement", policy_snapshot(psql) == owner_mutation_snapshot)
        psql("ALTER TABLE ONLY circles_app.users OWNER TO postgres;", role="fixture_superuser")
        check("owner mutation restoration returns the target relation snapshot", relation_security_snapshot(psql) == before_relations)

        # Retire only the twelve exact duplicates and then prove safe replay.
        psql(file=policy_sql)
        after_policies = policy_snapshot(psql)
        after_relations = relation_security_snapshot(psql)
        after_columns = native_column_acl_snapshot(psql)
        after_bindings = private_binding_snapshot(psql)
        expected_after = [row for row in before_policies if policy_key(row) not in TARGET_RETIREMENTS]
        write_json(output, "policy-expected-after.json", expected_after)
        write_json(output, "policy-after.json", after_policies)
        write_json(output, "relation-security-after.json", after_relations)
        write_json(output, "native-column-acl-after.json", after_columns)
        write_json(output, "private-bindings-after.json", after_bindings)

        removed = {policy_key(row) for row in before_policies} - {policy_key(row) for row in after_policies}
        check("exactly the twelve enumerated retirement names disappear", removed == TARGET_RETIREMENTS)
        check("policy after-image equals before-image minus only twelve retirements", after_policies == expected_after)
        check("successor circles_app policy count is 86", sum(row["schema"] == "circles_app" for row in after_policies) == 86)
        check("successor circles_admin policy count is 26", sum(row["schema"] == "circles_admin" for row in after_policies) == 26)
        assert_pair_semantics(after_policies, retired_may_be_absent=True)
        check("all twelve canonical survivors retain exact approved semantics", True)
        assert_restrictive_contract(after_policies)
        check("restrictive API denial and native lock-only policies remain unchanged", True)
        check("target owner, ACL, and RLS metadata are unchanged", after_relations == before_relations)
        check("native executor column ACLs are unchanged", after_columns == before_columns)
        assert_private_bindings_sealed(after_bindings)
        check("private binding seal is unchanged", after_bindings == before_bindings)
        psql(file=policy_sql)
        check("prepared policy consolidation replays safely", policy_snapshot(psql) == after_policies)

        # Synthetic runtime positive/negative checks are independent of any account or provider.
        psql(
            "INSERT INTO circles_app.users(id, \"openId\", name, role) VALUES "
            "(101, 'fixture-policy-owner', 'Fixture Owner', 'admin'); "
            "INSERT INTO circles_admin.operators(id, name, email, open_id, role, status) VALUES "
            "('11111111-1111-4111-8111-111111111111', 'Fixture Owner', 'owner@example.invalid', 'fixture-policy-owner', 'owner', 'active');"
        )
        psql(
            "INSERT INTO circles_admin.audit(id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note) VALUES "
            "('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111', 'Fixture Owner', 'owner', "
            "'33333333-3333-4333-8333-333333333333', 'policy.fixture', 'fixture', 'fixture', 'synthetic policy rehearsal');",
            role="circles_admin_runtime",
        )
        check("runtime audit INSERT with active matching operator remains allowed", True)
        check("runtime read of approved users projection remains allowed", psql("SELECT id FROM circles_app.users WHERE id = 101 LIMIT 1;", role="circles_admin_runtime") == "101")

        failed = psql(
            "INSERT INTO circles_admin.audit(id, actor_operator_id, actor_name, actor_role, request_id, action, target_kind, target_id, note) VALUES "
            "('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111', 'Fixture Owner', 'analyst', "
            "'55555555-5555-4555-8555-555555555555', 'policy.fixture', 'fixture', 'fixture', 'synthetic mismatch');",
            role="circles_admin_runtime",
            allowed=(0, 1, 2, 3),
        )
        check("runtime audit INSERT with a mismatched declared role remains denied", failed.returncode != 0 and "row-level security policy" in failed.stderr)
        failed = psql("UPDATE circles_admin.audit SET note = note;", role="circles_admin_runtime", allowed=(0, 1, 2, 3))
        check("runtime audit mutation remains denied", failed.returncode != 0)
        failed = psql("UPDATE circles_admin.audit SET note = note;", allowed=(0, 1, 2, 3))
        check("owner-side audit mutation still reaches immutable-audit trigger", failed.returncode != 0 and "circles_admin.audit is immutable" in failed.stderr)
        failed = psql("SELECT text FROM circles_app.messages LIMIT 1;", role="circles_admin_runtime", allowed=(0, 1, 2, 3))
        check("runtime cannot read protected source messages", failed.returncode != 0)
        failed = psql("SET ROLE anon; SELECT id FROM circles_app.users LIMIT 1;", role="api_policy_probe", allowed=(0, 1, 2, 3))
        check("anon remains denied selected-model access", failed.returncode != 0)
        failed = psql("SET ROLE authenticated; SELECT id FROM circles_app.users LIMIT 1;", role="api_policy_probe", allowed=(0, 1, 2, 3))
        check("authenticated remains denied selected-model access", failed.returncode != 0)
        failed = psql("SET ROLE circles_admin_native_executor; UPDATE circles_app.users SET \"updatedAt\" = now() WHERE id = 101;", role="native_policy_probe", allowed=(0, 1, 2, 3))
        check("native executor remains lock-only on users", failed.returncode != 0 and "row-level security policy" in failed.stderr)

        result.update(
            {
                "status": "passed",
                "postgres_server_version": psql("SHOW server_version;"),
                "psql_client_version": command([binaries["psql"], "--version"]).stdout.strip(),
                "policy_delta": -12,
                "source_policy_count": 86,
                "admin_policy_count": 26,
            }
        )
    except BaseException as error:  # Result intentionally avoids raw command output or environment values.
        result["failure_class"] = type(error).__name__
        result["failure_stage"] = stage
    finally:
        cleanup_complete = True
        if started and cluster is not None:
            stopped = command([binaries["pg_ctl"], "-D", cluster / "data", "-m", "immediate", "stop"], allowed=(0, 1, 2, 3))
            cleanup_complete = stopped.returncode == 0
        if cluster is not None and cluster.exists():
            shutil.rmtree(cluster)
        cleanup_complete = cleanup_complete and (cluster is None or not cluster.exists())
        result["cleanup_complete"] = cleanup_complete
        if not cleanup_complete:
            result["status"] = "failed"
        write_json(output, "rehearsal-results.json", result)

    if result["status"] != "passed":
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
