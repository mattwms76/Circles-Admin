#!/usr/bin/env python3
# Author: Grok
"""Rehearse prepared 005 only in a disposable local PostgreSQL fixture.

This script rejects deployment DSNs by accepting no DSN argument and running with a
small inherited environment. It starts PostgreSQL on a private Unix socket with TCP
disabled, uses only synthetic fixture rows, and removes its cluster on every path.
It does not apply SQL to Supabase or any other live database.
"""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument(
    "--output", required=True, help="new empty private evidence directory outside the repository"
)
parser.add_argument("--postgres-bin", default="/usr/lib/postgresql/16/bin")
parser.add_argument(
    "--psql-bin",
    help="optional local PostgreSQL client binary; records client/server versions separately",
)
parser.add_argument(
    "--psql-libdir",
    help="optional private libpq directory for the supplied client; no other environment is forwarded",
)
args = parser.parse_args()

REPO = Path(__file__).resolve().parents[1]
SQL = REPO / "integration/prepared-security-20261027/005_remaining_fk_indexes.sql"
FIXTURE = REPO / "fixtures/circles-current-schema.sql"
OUTPUT = Path(args.output).expanduser().resolve()
BIN = Path(args.postgres_bin).expanduser().resolve()
PSQL = Path(args.psql_bin).expanduser().resolve() if args.psql_bin else BIN / "psql"
PSQL_LIBDIR = Path(args.psql_libdir).expanduser().resolve() if args.psql_libdir else None
INSTALLER = REPO / "integration/circles-admin-security-install.sql"
EXPECTED_INSTALLER_SHA256 = "db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5"

if OUTPUT == REPO or REPO in OUTPUT.parents:
    parser.error("Evidence must remain outside the repository")
if OUTPUT.exists() and any(OUTPUT.iterdir()):
    parser.error("Choose a new or empty evidence directory; evidence is never overwritten")
OUTPUT.mkdir(parents=True, exist_ok=True)
for program in ("initdb", "pg_ctl"):
    candidate = BIN / program
    if not candidate.is_file() or not os.access(candidate, os.X_OK):
        parser.error(f"Missing executable: {candidate}")
if not PSQL.is_file() or not os.access(PSQL, os.X_OK):
    parser.error(f"Missing executable: {PSQL}")
if PSQL_LIBDIR is not None and (not PSQL_LIBDIR.is_dir() or not (PSQL_LIBDIR / "libpq.so.5").is_file()):
    parser.error("--psql-libdir must contain the private libpq.so.5 fixture library")
if not SQL.is_file() or not FIXTURE.is_file():
    parser.error("Required prepared SQL or synthetic fixture is absent")

# No inherited database/provider/signing environment is passed to subprocesses.
ENV = {"HOME": str(Path.home()), "PATH": "/usr/local/bin:/usr/bin:/bin", "LANG": "C.UTF-8", "CI": "1"}
if PSQL_LIBDIR is not None:
    ENV["LD_LIBRARY_PATH"] = str(PSQL_LIBDIR)
PORT = str(55800 + (os.getpid() % 1000))
checks: list[str] = []
cluster: Path | None = None
started = False
result: dict[str, object]


def run(command: list[object], *, input_text: str | None = None, ok: bool = True) -> subprocess.CompletedProcess[str]:
    completed = subprocess.run(
        [str(part) for part in command],
        input=input_text,
        text=True,
        capture_output=True,
        env=ENV,
        timeout=180,
    )
    if ok and completed.returncode:
        raise RuntimeError(
            f"Local fixture command failed: {command[0]}\n"
            f"{completed.stderr[-4000:]}\n{completed.stdout[-1000:]}"
        )
    return completed


def psql(*, sql: str | None = None, file: Path | None = None, role: str = "postgres", ok: bool = True) -> subprocess.CompletedProcess[str]:
    if (sql is None) == (file is None):
        raise ValueError("Supply exactly one of sql or file")
    command: list[object] = [
        PSQL,
        "-X",
        "-h",
        cluster,
        "-p",
        PORT,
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
        command += ["-f", file]
    else:
        command += ["-c", sql]
    return run(command, ok=ok)


def scalar(sql: str) -> str:
    return psql(sql=sql).stdout.strip()


def check(label: str, condition: bool) -> None:
    if not condition:
        raise AssertionError(label)
    checks.append(label)
    print(f"PASS {label}", flush=True)


def failed(*, sql: str | None = None, file: Path | None = None, expected: str) -> bool:
    completed = psql(sql=sql, file=file, ok=False)
    return completed.returncode != 0 and expected in completed.stderr


def source_index_count() -> int:
    return int(
        scalar(
            "SELECT count(*) "
            "FROM pg_catalog.pg_index AS i "
            "JOIN pg_catalog.pg_class AS c ON c.oid = i.indrelid "
            "JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace "
            "WHERE n.nspname = 'circles_app'"
        )
    )


def home_metadata() -> dict[str, object]:
    raw = scalar(
        "SELECT jsonb_build_object("
        "'constraint', (SELECT jsonb_build_object("
        "  'validated', fk.convalidated, 'update', fk.confupdtype, 'delete', fk.confdeltype, "
        "  'match', fk.confmatchtype, 'key', fk.conkey, 'foreign_key', fk.confkey"
        ") FROM pg_catalog.pg_constraint AS fk "
        "JOIN pg_catalog.pg_class AS child ON child.oid = fk.conrelid "
        "JOIN pg_catalog.pg_class AS parent ON parent.oid = fk.confrelid "
        "JOIN pg_catalog.pg_namespace AS n ON n.oid = child.relnamespace "
        "WHERE n.nspname = 'circles_app' AND child.relname = 'circles' "
        "  AND parent.relname = 'posts' AND fk.conname = 'circles_home_pinned_post_id_fkey' LIMIT 1), "
        "'tables', (SELECT jsonb_agg(jsonb_build_object("
        "  'name', c.relname, 'owner', r.rolname, 'rls', c.relrowsecurity, "
        "  'force_rls', c.relforcerowsecurity, 'acl', c.relacl) ORDER BY c.relname) "
        "FROM pg_catalog.pg_class AS c "
        "JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace "
        "JOIN pg_catalog.pg_roles AS r ON r.oid = c.relowner "
        "WHERE n.nspname = 'circles_app' AND c.relname IN ('circles', 'posts')), "
        "'indexes', (SELECT jsonb_agg(jsonb_build_object("
        "  'name', i.relname, 'valid', x.indisvalid, 'ready', x.indisready, "
        "  'definition', pg_catalog.pg_get_indexdef(i.oid)) ORDER BY i.relname) "
        "FROM pg_catalog.pg_index AS x "
        "JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid "
        "JOIN pg_catalog.pg_class AS t ON t.oid = x.indrelid "
        "JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace "
        "WHERE n.nspname = 'circles_app' AND t.relname = 'circles')"
        ")"
    )
    return json.loads(raw)


try:
    check("approved installer remains byte-identical", hashlib.sha256(INSTALLER.read_bytes()).hexdigest() == EXPECTED_INSTALLER_SHA256)
    prepared_text = SQL.read_text()
    concurrent_commands = [
        line for line in prepared_text.splitlines() if line.startswith("CREATE INDEX CONCURRENTLY")
    ]
    check("prepared SQL is outside registered migrations and names one concurrent CREATE", len(concurrent_commands) == 1 and "drizzle/migrations" not in str(SQL))
    check(
        "prepared SQL has no executable IF NOT EXISTS index command",
        not any(
            line.lstrip().startswith("CREATE INDEX IF NOT EXISTS")
            for line in prepared_text.splitlines()
        ),
    )
    check("prepared SQL has no transaction wrapper", "BEGIN;" not in prepared_text and "COMMIT;" not in prepared_text)

    cluster = Path(tempfile.mkdtemp(prefix="circles-fk-indexes.", dir="/tmp"))
    run([BIN / "initdb", "-D", cluster / "data", "-U", "fixture_superuser", "--auth=trust", "--no-locale", "--encoding=UTF8"])
    run([
        BIN / "pg_ctl",
        "-D",
        cluster / "data",
        "-l",
        cluster / "server.log",
        "-o",
        f"-k {cluster} -p {PORT} -c listen_addresses=",
        "start",
    ])
    started = True
    check("fixture has no TCP listener", psql(sql="SHOW listen_addresses", role="fixture_superuser").stdout.strip() == "")
    psql(sql="CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres;", role="fixture_superuser")
    psql(sql="CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;", role="fixture_superuser")
    psql(file=FIXTURE)

    before = home_metadata()
    constraint = before["constraint"]
    check(
        "fixture preserves the captured NOT VALID SET NULL home-pin FK shape",
        constraint == {"validated": False, "update": "a", "delete": "n", "match": "s", "key": [13], "foreign_key": [1]},
    )
    check("fixture selected-app baseline is 70 indexes", source_index_count() == 70)

    # Seed only synthetic rows so an intentionally failing concurrent expression build leaves an invalid index.
    psql(sql="INSERT INTO circles_app.users(\"openId\", name) VALUES ('fixture-owner', 'Fixture Owner');")
    psql(sql="INSERT INTO circles_app.circles(\"ownerId\", name, description, category) VALUES (1, 'Fixture Circle', 'Synthetic only', 'fixture');")
    psql(sql="INSERT INTO circles_app.posts(\"authorId\", \"circleId\", text) VALUES (1, 1, 'Synthetic only');")
    psql(sql="UPDATE circles_app.circles SET \"pinnedPostId\" = 1 WHERE id = 1;")

    # A same-named wrong-definition relation must fail before any partial build.
    psql(sql='CREATE INDEX "circles_home_pinned_post_idx" ON circles_app.circles ("ownerId");')
    check("preflight rejects wrong-definition proposed-name collision", failed(file=SQL, expected="already occupied"))
    check("named collision creates no extra index", source_index_count() == 71)
    psql(sql='DROP INDEX circles_app."circles_home_pinned_post_idx";')

    # First-key coverage, including an invalid concurrent-build artifact, is a stop condition.
    psql(sql="CREATE FUNCTION circles_app.fixture_fail_index(integer) RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $$ BEGIN RAISE EXCEPTION 'fixture index failure'; END $$;")
    check(
        "fixture can leave an invalid first-key covering index after failed concurrent build",
        failed(
            sql='CREATE INDEX CONCURRENTLY circles_home_invalid_cover_idx ON circles_app.circles ("pinnedPostId", circles_app.fixture_fail_index("ownerId"));',
            expected="fixture index failure",
        )
        and scalar(
            "SELECT (NOT x.indisvalid AND NOT x.indisready)::text "
            "FROM pg_catalog.pg_index AS x JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid "
            "WHERE i.relname = 'circles_home_invalid_cover_idx'"
        )
        == "true",
    )
    check("preflight rejects invalid first-key coverage rather than reusing or dropping it", failed(file=SQL, expected="already has a first-key child-column index"))
    check("invalid coverage guard creates no proposed index", scalar("SELECT count(*) FROM pg_catalog.pg_class AS c JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace WHERE n.nspname = 'circles_app' AND c.relname = 'circles_home_pinned_post_idx'") == "0")
    psql(sql="DROP INDEX CONCURRENTLY circles_app.circles_home_invalid_cover_idx;")

    # psql -f preserves a single session while executing each top-level statement with autocommit.
    psql(file=SQL)
    after_home = home_metadata()
    proposed = [item for item in after_home["indexes"] if item["name"] == "circles_home_pinned_post_idx"]
    check(
        "home-pin concurrent index is valid ready nonunique full btree on the quoted child column",
        len(proposed) == 1
        and proposed[0]["valid"] is True
        and proposed[0]["ready"] is True
        and proposed[0]["definition"] == 'CREATE INDEX circles_home_pinned_post_idx ON circles_app.circles USING btree ("pinnedPostId")',
    )
    check("005 alone moves synthetic selected-app index count from 70 to 71", source_index_count() == 71)
    check("prepared SQL rerun fails safely on occupied name", failed(file=SQL, expected="already occupied"))
    check(
        "FK shape and existing circles/posts ownership RLS ACL metadata remain unchanged",
        before["constraint"] == after_home["constraint"] and before["tables"] == after_home["tables"],
    )

    # Existing 002 remains unchanged and, with 005, establishes the planned 70 -> 75 successor count.
    psql(file=REPO / "integration/prepared-maintenance-20261027/002_high_priority_fk_indexes.sql")
    combined_names = {
        row["name"]
        for row in home_metadata()["indexes"]
        if row["name"] == "circles_home_pinned_post_idx"
    }
    combined_indexes = json.loads(
        scalar(
            "SELECT coalesce(jsonb_agg(jsonb_build_object('name', i.relname, 'valid', x.indisvalid, 'ready', x.indisready) ORDER BY i.relname), '[]'::jsonb) "
            "FROM pg_catalog.pg_index AS x "
            "JOIN pg_catalog.pg_class AS i ON i.oid = x.indexrelid "
            "JOIN pg_catalog.pg_class AS t ON t.oid = x.indrelid "
            "JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace "
            "WHERE n.nspname = 'circles_app' AND i.relname IN ("
            "'messages_author_idx', 'comments_author_idx', 'reports_reporter_idx', "
            "'moderation_cases_subject_user_idx', 'circles_home_pinned_post_idx')"
        )
    )
    check(
        "existing 002 plus 005 establishes five valid ready selected-app successor indexes",
        combined_names == {"circles_home_pinned_post_idx"}
        and [row["name"] for row in combined_indexes]
        == [
            "circles_home_pinned_post_idx",
            "comments_author_idx",
            "messages_author_idx",
            "moderation_cases_subject_user_idx",
            "reports_reporter_idx",
        ]
        and all(row["valid"] and row["ready"] for row in combined_indexes),
    )
    check("combined prepared successor contract is 70 to 75 selected-app indexes", source_index_count() == 75)

    catalog = {
        "home_pin_after_005": after_home,
        "combined_successor_indexes": combined_indexes,
        "source_index_count_after_002_and_005": source_index_count(),
    }
    (OUTPUT / "fk-indexes-catalog.json").write_text(json.dumps(catalog, indent=2) + "\n")
    server_version = scalar("SHOW server_version")
    result = {
        "status": "passed",
        "postgres_server_version": server_version,
        "postgres17_fixture_rehearsal_complete": server_version.startswith("17."),
        "psql_client_version": run([PSQL, "--version"]).stdout.strip(),
        "postgres_server_bin": str(BIN),
        "psql_client_bin": str(PSQL),
        "executed_assertions": len(checks),
        "checks": checks,
        "sql_sha256": hashlib.sha256(SQL.read_bytes()).hexdigest(),
        "installer_sha256": hashlib.sha256(INSTALLER.read_bytes()).hexdigest(),
        "synthetic_fixture_only": True,
        "tcp_listener": False,
        "production_connections": False,
        "production_changes": False,
        "provider_or_account_requests": False,
        "live_approval_requires_current_catalog_owner_and_exact_payload_approval": True,
    }
except BaseException as error:
    result = {
        "status": "failed",
        "error": str(error),
        "executed_assertions": len(checks),
        "checks": checks,
        "synthetic_fixture_only": True,
        "production_connections": False,
        "production_changes": False,
    }
    print(f"FAILED {error}", flush=True)
finally:
    cleanup_complete = True
    if started and cluster is not None:
        stopped = run([BIN / "pg_ctl", "-D", cluster / "data", "-m", "immediate", "stop"], ok=False)
        cleanup_complete = stopped.returncode == 0
    if cluster is not None and cluster.exists():
        shutil.rmtree(cluster)
    cleanup_complete = cleanup_complete and (cluster is None or not cluster.exists())
    result["cleanup_complete"] = cleanup_complete
    if not cleanup_complete:
        result["status"] = "failed"
    (OUTPUT / "fk-indexes-rehearsal-results.json").write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps({key: value for key, value in result.items() if key != "checks"}), flush=True)
    if result["status"] != "passed":
        raise SystemExit(1)
