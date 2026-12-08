#!/usr/bin/env bash
# Applies migration 0014 to a disposable local PostgreSQL cluster on a private
# unix socket (no TCP listener) and runs the assertions in the neighbouring SQL
# file. It never connects to any configured database. POSTGRES_BIN may point at
# a PostgreSQL bin directory; otherwise the newest /usr/lib/postgresql is used.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="${POSTGRES_BIN:-}"
if [[ -z "$BIN" ]]; then
  BIN="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)"
fi
[[ -x "$BIN/initdb" ]] || { echo "PostgreSQL binaries not found; set POSTGRES_BIN" >&2; exit 64; }
WORK="$(mktemp -d /tmp/circles-workflow-rehearsal.XXXXXX)"
cleanup() { "$BIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
"$BIN/initdb" -D "$WORK/data" -U boot --auth=trust >/dev/null
"$BIN/pg_ctl" -D "$WORK/data" -o "-c listen_addresses='' -k $WORK" -l "$WORK/log" -w start >/dev/null
psql_boot() { "$BIN/psql" -h "$WORK" -U boot -v ON_ERROR_STOP=1 -X -q "$@"; }
psql_boot -d postgres -c "CREATE DATABASE rehearsal"
psql_boot -d rehearsal <<'SQL'
CREATE ROLE postgres NOSUPERUSER CREATEROLE BYPASSRLS LOGIN;
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE ROLE circles_admin_runtime NOLOGIN NOBYPASSRLS;
CREATE ROLE circles_admin_native_executor NOLOGIN NOBYPASSRLS;
CREATE ROLE circles_app_runtime NOLOGIN NOBYPASSRLS;
GRANT postgres TO boot;
SQL
# The real base schema (0001), as the owner, so the table shapes are not stubs.
sed -e 's/^BEGIN;$/BEGIN; SET LOCAL ROLE postgres;/' "$ROOT/drizzle/migrations/0001_circles_admin_schema.sql" > "$WORK/0001.sql"
psql_boot -d rehearsal -c "GRANT CREATE ON DATABASE rehearsal TO postgres" -f "$WORK/0001.sql" >/dev/null 2>"$WORK/0001.err" || { cat "$WORK/0001.err" >&2; exit 1; }
psql_boot -d rehearsal -c "GRANT USAGE ON SCHEMA circles_admin TO circles_admin_runtime, circles_app_runtime"
migrate() {
  sed -e 's/^BEGIN;$/BEGIN; SET LOCAL ROLE postgres;/' "$ROOT/drizzle/migrations/$1" |
    psql_boot -d rehearsal >/dev/null
}
# The appeal-status function names the mobile tables, so a disposable cluster
# needs those two tables before migration 0016 is created. They hold no policies
# and are not granted to the runtime roles.
psql_boot -d rehearsal <<'SQL'
SET ROLE postgres;
CREATE SCHEMA circles_app;
CREATE TABLE circles_app."moderationCases" (
  id integer PRIMARY KEY,
  "postId" integer NOT NULL
);
CREATE TABLE circles_app."moderationAppeals" (
  id integer PRIMARY KEY,
  "caseId" integer NOT NULL,
  "authorId" integer NOT NULL,
  reason text NOT NULL,
  status text NOT NULL,
  "createdAt" timestamptz NOT NULL,
  "decidedById" integer,
  "decisionNote" text
);
RESET ROLE;
SQL
for file in 0014_admin_workflow_extensions.sql 0015_admin_workflow_advisor_followups.sql 0016_admin_appeal_status_reader.sql; do
  migrate "$file"
  migrate "$file"   # idempotent: a second application must succeed
done
psql_boot -d rehearsal -t -A -f "$ROOT/scripts/rehearse-workflow-extensions.sql" | grep -v "^$"
