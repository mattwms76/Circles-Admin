#!/usr/bin/env python3
# Author: Grok
"""Exercise prepared SQL PostgreSQL-major guards on a real disposable PG16 server.

This script accepts no DSN, strips inherited service credentials, binds the fixture only
on a private Unix socket, and proves each guarded executable draft rejects before its
persistent DDL can modify the fixture catalog. It is intentionally separate from the
PG17 positive rehearsals.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


REPO = Path(__file__).resolve().parents[1]
DRAFTS = (
    Path("integration/prepared-maintenance-20261027/001_admin_trigger_search_paths.sql"),
    Path("integration/prepared-maintenance-20261027/002_high_priority_fk_indexes.sql"),
    Path("integration/prepared-maintenance-20261027/003_consolidate_duplicate_rls.sql"),
    Path("integration/prepared-security-20261027/004_native_application_binding.sql"),
    Path("integration/prepared-security-20261027/005_remaining_fk_indexes.sql"),
    Path("integration/prepared-security-20261027/006_validate_source_constraints.sql"),
    Path("integration/prepared-security-20261027/008_admin_covering_fk_indexes.sql"),
    Path("integration/prepared-security-20261027/009_private_store_transactions_fk_index.sql"),
)
SAFE_ENV = {
    "HOME": str(Path.home()),
    "PATH": "/usr/local/bin:/usr/bin:/bin",
    "LANG": "C.UTF-8",
    "LC_ALL": "C.UTF-8",
    "CI": "1",
}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, help="new private evidence directory outside the repository")
    parser.add_argument("--postgres-bin", default="/usr/lib/postgresql/16/bin")
    parser.add_argument("--psql-bin", default="/usr/lib/postgresql/16/bin/psql")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    output = Path(args.output).expanduser().resolve()
    postgres_bin = Path(args.postgres_bin).expanduser().resolve()
    psql_bin = Path(args.psql_bin).expanduser().resolve()
    if output == REPO or REPO in output.parents:
        raise SystemExit("--output must be outside the repository")
    if output.exists() and any(output.iterdir()):
        raise SystemExit("--output must be new or empty")
    if not all((postgres_bin / name).is_file() and os.access(postgres_bin / name, os.X_OK) for name in ("initdb", "pg_ctl", "postgres")):
        raise SystemExit("--postgres-bin must contain executable PG16 initdb, pg_ctl, and postgres")
    if not psql_bin.is_file() or not os.access(psql_bin, os.X_OK):
        raise SystemExit("--psql-bin must name an executable local PostgreSQL client")
    if any(not (REPO / draft).is_file() for draft in DRAFTS):
        raise SystemExit("a guarded prepared draft is missing")

    output.mkdir(parents=True, mode=0o700)
    cluster = Path(tempfile.mkdtemp(prefix="circles-version-guard-pg16.", dir="/tmp"))
    socket_dir = cluster / "socket"
    port = "55563"
    started = False
    checks: list[str] = []
    result: dict[str, object] = {
        "status": "failed",
        "scope": "real disposable PostgreSQL 16 fixture; private Unix socket; no DSN or production connection",
        "production_connections": False,
        "production_changes": False,
        "tcp_listener": False,
        "checks": checks,
    }

    def run(command: list[Path | str], *, ok: bool = True) -> subprocess.CompletedProcess[str]:
        completed = subprocess.run(
            [str(item) for item in command],
            text=True,
            capture_output=True,
            env=SAFE_ENV,
            timeout=120,
            check=False,
        )
        if ok and completed.returncode != 0:
            raise RuntimeError(f"local fixture command failed: {Path(str(command[0])).name}")
        return completed

    def psql(*, sql: str | None = None, file: Path | None = None, ok: bool = True) -> subprocess.CompletedProcess[str]:
        if (sql is None) == (file is None):
            raise ValueError("supply exactly one of sql or file")
        command: list[Path | str] = [
            psql_bin,
            "-X",
            "-h",
            socket_dir,
            "-p",
            port,
            "-U",
            "postgres",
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

    def catalog_snapshot() -> object:
        statement = """
            SELECT jsonb_build_object(
              'relations', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('schema', n.nspname, 'name', c.relname, 'kind', c.relkind)
                  ORDER BY n.nspname, c.relname, c.relkind)
                FROM pg_catalog.pg_class AS c
                JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
                WHERE n.nspname NOT LIKE 'pg_%'
                  AND n.nspname <> 'information_schema'
              ), '[]'::jsonb),
              'functions', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('schema', n.nspname, 'name', p.proname,
                  'args', pg_catalog.oidvectortypes(p.proargtypes)) ORDER BY n.nspname, p.proname, p.oid)
                FROM pg_catalog.pg_proc AS p
                JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
                WHERE n.nspname NOT LIKE 'pg_%'
                  AND n.nspname <> 'information_schema'
              ), '[]'::jsonb),
              'roles', COALESCE((
                SELECT jsonb_agg(rolname ORDER BY rolname)
                FROM pg_catalog.pg_roles
                WHERE rolname NOT LIKE 'pg_%'
              ), '[]'::jsonb)
            );
        """
        raw = psql(sql=statement).stdout.strip()
        return json.loads(raw)

    try:
        run([postgres_bin / "initdb", "-D", cluster / "data", "-U", "postgres", "--auth=trust", "--no-locale", "--encoding=UTF8"])
        socket_dir.mkdir(mode=0o700)
        run([
            postgres_bin / "pg_ctl",
            "-D",
            cluster / "data",
            "-l",
            cluster / "server.log",
            "-o",
            f"-k {socket_dir} -p {port} -c listen_addresses= -c unix_socket_permissions=0700",
            "start",
        ])
        started = True
        if psql(sql="SHOW listen_addresses;").stdout.strip() != "":
            raise RuntimeError("fixture unexpectedly enabled a TCP listener")
        checks.append("fixture has no TCP listener")
        server_version_num = psql(sql="SHOW server_version_num;").stdout.strip()
        if not (server_version_num.startswith("16") and int(server_version_num) < 170000):
            raise RuntimeError("negative fixture is not a real PostgreSQL 16 server")
        checks.append("fixture is a real PostgreSQL 16 server")

        draft_results: list[dict[str, object]] = []
        for draft in DRAFTS:
            before = catalog_snapshot()
            completed = psql(file=REPO / draft, ok=False)
            diagnostic = completed.stdout + completed.stderr
            if completed.returncode == 0 or "PostgreSQL 17.x is required for this prepared artifact" not in diagnostic:
                raise RuntimeError(f"{draft}: PostgreSQL 17 major guard did not reject the PG16 fixture")
            after = catalog_snapshot()
            if after != before:
                raise RuntimeError(f"{draft}: catalog changed despite PostgreSQL 17 major guard rejection")
            checks.append(f"{draft.name} rejects PostgreSQL 16 before persistent catalog change")
            draft_results.append({"file": str(draft), "returncode": completed.returncode, "catalog_unchanged": True})

        result.update(
            {
                "status": "passed",
                "postgres_server_version": psql(sql="SHOW server_version;").stdout.strip(),
                "postgres_server_version_num": server_version_num,
                "psql_client_version": run([psql_bin, "--version"]).stdout.strip(),
                "draft_results": draft_results,
            }
        )
    except BaseException as error:
        result["error_type"] = type(error).__name__
        result["error"] = str(error)
    finally:
        cleanup_complete = True
        if started:
            cleanup_complete = run([postgres_bin / "pg_ctl", "-D", cluster / "data", "-m", "immediate", "stop"], ok=False).returncode == 0
        shutil.rmtree(cluster, ignore_errors=True)
        cleanup_complete = cleanup_complete and not cluster.exists()
        result["cleanup_complete"] = cleanup_complete
        result["executed_assertions"] = len(checks)
        if not cleanup_complete:
            result["status"] = "failed"
        (output / "rehearsal-results.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
        print(json.dumps({key: value for key, value in result.items() if key not in {"checks", "draft_results"}}, sort_keys=True))

    return 0 if result["status"] == "passed" else 1


if __name__ == "__main__":
    raise SystemExit(main())
