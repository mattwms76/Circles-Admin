#!/usr/bin/env python3
# Author: Grok
"""Rehearse prepared 008/009 only in a disposable local PostgreSQL 17 fixture.

This accepts no DSN and forwards no database, provider, token, or deployment environment. It
starts a private Unix-socket-only cluster with synthetic metadata only, exercises collision and
coverage refusal paths, and removes the fixture on every path. It never contacts Supabase or a
production database and does not measure performance.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


REPO = Path(__file__).resolve().parents[1]
ADMIN_SQL = REPO / "integration/prepared-security-20261027/008_admin_covering_fk_indexes.sql"
PRIVATE_SQL = REPO / "integration/prepared-security-20261027/009_private_store_transactions_fk_index.sql"
INSTALLER = REPO / "integration/circles-admin-security-install.sql"
INSTALLER_SHA256 = "db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5"
SAFE_ENV = {
    "HOME": str(Path.home()),
    "PATH": "/usr/local/bin:/usr/bin:/bin",
    "LANG": "C.UTF-8",
    "LC_ALL": "C.UTF-8",
    "CI": "1",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, help="new empty private evidence directory outside the repository")
    parser.add_argument("--postgres-bin", default="/usr/lib/postgresql/17/bin")
    parser.add_argument("--psql-bin", help="optional matching PostgreSQL client binary")
    parser.add_argument("--psql-libdir", help="optional private directory containing libpq.so.5 for --psql-bin")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    output = Path(args.output).expanduser().resolve()
    postgres_bin = Path(args.postgres_bin).expanduser().resolve()
    psql_bin = Path(args.psql_bin).expanduser().resolve() if args.psql_bin else postgres_bin / "psql"
    psql_libdir = Path(args.psql_libdir).expanduser().resolve() if args.psql_libdir else None
    if output == REPO or REPO in output.parents:
        raise SystemExit("--output must be outside the repository")
    if output.exists() and any(output.iterdir()):
        raise SystemExit("--output must be new or empty")
    if not all((postgres_bin / name).is_file() and os.access(postgres_bin / name, os.X_OK) for name in ("initdb", "pg_ctl", "postgres")):
        raise SystemExit("--postgres-bin must contain executable PostgreSQL 17 initdb, pg_ctl, and postgres")
    if not psql_bin.is_file() or not os.access(psql_bin, os.X_OK):
        raise SystemExit("--psql-bin must name an executable PostgreSQL client")
    if psql_libdir is not None and (not psql_libdir.is_dir() or not (psql_libdir / "libpq.so.5").is_file()):
        raise SystemExit("--psql-libdir must contain libpq.so.5")
    if not ADMIN_SQL.is_file() or not PRIVATE_SQL.is_file() or not INSTALLER.is_file():
        raise SystemExit("prepared SQL or immutable installer is missing")

    output.mkdir(parents=True, mode=0o700)
    env = dict(SAFE_ENV)
    if psql_libdir is not None:
        env["LD_LIBRARY_PATH"] = str(psql_libdir)
    port = str(56800 + (os.getpid() % 1000))
    checks: list[str] = []
    cluster: Path | None = None
    started = False
    result: dict[str, object] = {
        "status": "failed",
        "synthetic_fixture_only": True,
        "production_connections": False,
        "production_changes": False,
        "provider_or_account_requests": False,
        "tcp_listener": False,
    }

    def run(command: list[Path | str], *, input_text: str | None = None, ok: bool = True) -> subprocess.CompletedProcess[str]:
        completed = subprocess.run(
            [str(item) for item in command],
            input=input_text,
            text=True,
            capture_output=True,
            env=env,
            timeout=180,
            check=False,
        )
        if ok and completed.returncode:
            raise RuntimeError(
                f"local fixture command failed: {command[0]}\n{completed.stderr[-4000:]}\n{completed.stdout[-1000:]}"
            )
        return completed

    def psql(
        *,
        sql: str | None = None,
        file: Path | None = None,
        role: str = "postgres",
        ok: bool = True,
    ) -> subprocess.CompletedProcess[str]:
        if (sql is None) == (file is None):
            raise ValueError("supply exactly one of sql or file")
        command: list[Path | str] = [
            psql_bin,
            "-X",
            "-h",
            cluster or Path("/missing-cluster"),
            "-p",
            port,
            "-U",
            role,
            "-d",
            "postgres",
            "-v",
            "ON_ERROR_STOP=1",
            "-q",
            "-t",
            "-A",
        ]
        if file is not None:
            command.extend(("-f", file))
        else:
            command.extend(("-c", sql or ""))
        return run(command, ok=ok)

    def scalar(sql: str, *, role: str = "postgres") -> str:
        return psql(sql=sql, role=role).stdout.strip()

    def check(label: str, condition: bool) -> None:
        if not condition:
            raise AssertionError(label)
        checks.append(label)
        print(f"PASS {label}", flush=True)

    def failed(*, sql: str | None = None, file: Path | None = None, expected: str) -> bool:
        completed = psql(sql=sql, file=file, ok=False)
        return completed.returncode != 0 and expected in (completed.stdout + completed.stderr)

    def metadata() -> object:
        raw = scalar(
            "SELECT jsonb_build_object("
            "'relations', (SELECT jsonb_agg(jsonb_build_object("
            "  'schema', n.nspname, 'table', c.relname, 'owner', r.rolname, "
            "  'rls', c.relrowsecurity, 'force_rls', c.relforcerowsecurity) "
            "  ORDER BY n.nspname, c.relname) "
            "  FROM pg_catalog.pg_class c "
            "  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace "
            "  JOIN pg_catalog.pg_roles r ON r.oid=c.relowner "
            "  WHERE n.nspname IN ('circles_admin','private') AND c.relkind='r'), "
            "'constraints', (SELECT jsonb_agg(jsonb_build_object("
            "  'name', conname, 'validated', convalidated, 'update', confupdtype, 'delete', confdeltype, "
            "  'child', conrelid::regclass::text, 'parent', confrelid::regclass::text, 'key', conkey, 'foreign_key', confkey) "
            "  ORDER BY conname) FROM pg_catalog.pg_constraint "
            "  WHERE conname IN ('entity_state_updated_by_fkey','report_reviews_reviewer_operator_id_fkey',"
            "  'settings_updated_by_fkey','store_transactions_user_id_fkey'))"
            ")"
        )
        return json.loads(raw)

    def indexes(schema: str, names: list[str]) -> list[dict[str, object]]:
        quoted_names = ",".join("'" + name + "'" for name in names)
        raw = scalar(
            "SELECT coalesce(jsonb_agg(jsonb_build_object("
            "'name', i.relname, 'valid', x.indisvalid, 'ready', x.indisready, "
            "'unique', x.indisunique, 'definition', pg_catalog.pg_get_indexdef(i.oid)) ORDER BY i.relname), "
            "'[]'::jsonb) FROM pg_catalog.pg_index x "
            "JOIN pg_catalog.pg_class i ON i.oid=x.indexrelid "
            "JOIN pg_catalog.pg_namespace n ON n.oid=i.relnamespace "
            f"WHERE n.nspname='{schema}' AND i.relname IN ({quoted_names})"
        )
        return json.loads(raw)

    try:
        admin_text = ADMIN_SQL.read_text(encoding="utf-8")
        private_text = PRIVATE_SQL.read_text(encoding="utf-8")
        check("immutable installer remains byte-identical", hashlib.sha256(INSTALLER.read_bytes()).hexdigest() == INSTALLER_SHA256)
        check(
            "admin proposal contains exactly three top-level concurrent creates and no executable IF NOT EXISTS",
            sum(line.startswith("CREATE INDEX CONCURRENTLY") for line in admin_text.splitlines()) == 3
            and "CREATE INDEX IF NOT EXISTS" not in admin_text
            and "BEGIN;" not in admin_text
            and "COMMIT;" not in admin_text,
        )
        check(
            "private proposal contains exactly one top-level concurrent create and no executable IF NOT EXISTS",
            sum(line.startswith("CREATE INDEX CONCURRENTLY") for line in private_text.splitlines()) == 1
            and "CREATE INDEX IF NOT EXISTS" not in private_text
            and "BEGIN;" not in private_text
            and "COMMIT;" not in private_text,
        )

        cluster = Path(tempfile.mkdtemp(prefix="circles-owner-fk-indexes.", dir="/tmp"))
        run([postgres_bin / "initdb", "-D", cluster / "data", "-U", "fixture_superuser", "--auth=trust", "--no-locale", "--encoding=UTF8"])
        run([
            postgres_bin / "pg_ctl",
            "-D",
            cluster / "data",
            "-l",
            cluster / "server.log",
            "-o",
            f"-k {cluster} -p {port} -c listen_addresses= -c unix_socket_permissions=0700",
            "start",
        ])
        started = True
        check(
            "fixture has no TCP listener",
            scalar("SHOW listen_addresses", role="fixture_superuser") == "",
        )
        server_version = scalar("SHOW server_version", role="fixture_superuser")
        check("fixture is PostgreSQL 17", server_version.startswith("17."))
        psql(
            sql="CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; "
            "ALTER DATABASE postgres OWNER TO postgres; "
            "CREATE SCHEMA circles_admin AUTHORIZATION postgres; "
            "CREATE SCHEMA private AUTHORIZATION postgres;",
            role="fixture_superuser",
        )
        psql(
            sql="CREATE TABLE circles_admin.operators (id uuid PRIMARY KEY); "
            "CREATE TABLE circles_admin.entity_state (entity_kind text NOT NULL, entity_id text NOT NULL, updated_by uuid NOT NULL, "
            "PRIMARY KEY (entity_kind, entity_id), CONSTRAINT entity_state_updated_by_fkey FOREIGN KEY (updated_by) "
            "REFERENCES circles_admin.operators(id) ON DELETE RESTRICT); "
            "CREATE TABLE circles_admin.report_reviews (id uuid PRIMARY KEY, reviewer_operator_id uuid NOT NULL, "
            "CONSTRAINT report_reviews_reviewer_operator_id_fkey FOREIGN KEY (reviewer_operator_id) "
            "REFERENCES circles_admin.operators(id) ON DELETE RESTRICT); "
            "CREATE TABLE circles_admin.settings (singleton boolean PRIMARY KEY, updated_by uuid, "
            "CONSTRAINT settings_updated_by_fkey FOREIGN KEY (updated_by) "
            "REFERENCES circles_admin.operators(id) ON DELETE SET NULL); "
            "CREATE TABLE private.profiles (id uuid PRIMARY KEY); "
            "CREATE TABLE private.store_transactions (id uuid PRIMARY KEY, user_id uuid NOT NULL, "
            "CONSTRAINT store_transactions_user_id_fkey FOREIGN KEY (user_id) "
            "REFERENCES private.profiles(id) ON DELETE CASCADE); "
            "ALTER TABLE circles_admin.entity_state ENABLE ROW LEVEL SECURITY; "
            "ALTER TABLE circles_admin.entity_state FORCE ROW LEVEL SECURITY; "
            "ALTER TABLE private.store_transactions ENABLE ROW LEVEL SECURITY; "
            "ALTER TABLE private.store_transactions FORCE ROW LEVEL SECURITY;"
        )
        before = metadata()

        psql(sql="CREATE INDEX circles_admin_entity_state_updated_by_idx ON circles_admin.entity_state (entity_id);")
        check("admin proposal rejects a wrong-definition proposed-name collision", failed(file=ADMIN_SQL, expected="already occupied"))
        psql(sql="DROP INDEX circles_admin.circles_admin_entity_state_updated_by_idx;")
        psql(sql="CREATE INDEX fixture_entity_state_updated_by_cover_idx ON circles_admin.entity_state (updated_by);")
        check("admin proposal rejects existing first-key coverage", failed(file=ADMIN_SQL, expected="already has a first-key child-column index"))
        psql(sql="DROP INDEX circles_admin.fixture_entity_state_updated_by_cover_idx;")

        psql(file=ADMIN_SQL)
        admin_names = [
            "circles_admin_entity_state_updated_by_idx",
            "circles_admin_report_reviews_reviewer_operator_idx",
            "circles_admin_settings_updated_by_idx",
        ]
        admin_indexes = indexes("circles_admin", admin_names)
        check(
            "three admin candidate indexes are valid ready nonunique full btrees",
            [item["name"] for item in admin_indexes] == admin_names
            and all(item["valid"] and item["ready"] and not item["unique"] for item in admin_indexes),
        )
        check("admin proposal rerun fails safely on occupied name", failed(file=ADMIN_SQL, expected="already occupied"))

        psql(sql="CREATE INDEX private_store_transactions_user_idx ON private.store_transactions (id);")
        check("private proposal rejects a wrong-definition proposed-name collision", failed(file=PRIVATE_SQL, expected="already occupied"))
        psql(sql="DROP INDEX private.private_store_transactions_user_idx;")
        psql(sql="CREATE INDEX fixture_store_transactions_user_cover_idx ON private.store_transactions (user_id);")
        check("private proposal rejects existing first-key coverage", failed(file=PRIVATE_SQL, expected="already has a first-key child-column index"))
        psql(sql="DROP INDEX private.fixture_store_transactions_user_cover_idx;")

        psql(file=PRIVATE_SQL)
        private_indexes = indexes("private", ["private_store_transactions_user_idx"])
        check(
            "private candidate index is valid ready nonunique full btree",
            len(private_indexes) == 1
            and private_indexes[0]["valid"]
            and private_indexes[0]["ready"]
            and not private_indexes[0]["unique"],
        )
        check("private proposal rerun fails safely on occupied name", failed(file=PRIVATE_SQL, expected="already occupied"))
        check("relations, RLS flags, owners, and FK metadata remain unchanged", metadata() == before)

        result.update(
            {
                "status": "passed",
                "postgres_server_version": server_version,
                "psql_client_version": run([psql_bin, "--version"]).stdout.strip(),
                "postgres_server_bin": str(postgres_bin),
                "psql_client_bin": str(psql_bin),
                "admin_sql_sha256": hashlib.sha256(ADMIN_SQL.read_bytes()).hexdigest(),
                "private_sql_sha256": hashlib.sha256(PRIVATE_SQL.read_bytes()).hexdigest(),
                "installer_sha256": INSTALLER_SHA256,
                "executed_assertions": len(checks),
                "checks": checks,
                "requires_current_catalog_owner_workload_and_exact_payload_approval": True,
            }
        )
        (output / "owner-covering-fk-indexes-catalog.json").write_text(
            json.dumps({"before": before, "admin_indexes": admin_indexes, "private_indexes": private_indexes}, indent=2) + "\n",
            encoding="utf-8",
        )
    except BaseException as error:
        result.update({"status": "failed", "error_type": type(error).__name__, "error": str(error), "executed_assertions": len(checks), "checks": checks})
        print(f"FAILED {error}", flush=True)
    finally:
        cleanup_complete = True
        if started and cluster is not None:
            cleanup_complete = run([postgres_bin / "pg_ctl", "-D", cluster / "data", "-m", "immediate", "stop"], ok=False).returncode == 0
        if cluster is not None:
            shutil.rmtree(cluster, ignore_errors=True)
            cleanup_complete = cleanup_complete and not cluster.exists()
        result["cleanup_complete"] = cleanup_complete
        if not cleanup_complete:
            result["status"] = "failed"
        (output / "owner-covering-fk-indexes-rehearsal-results.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({key: value for key, value in result.items() if key not in {"checks"}}, sort_keys=True), flush=True)

    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
