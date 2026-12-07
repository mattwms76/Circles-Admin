#!/usr/bin/env bash
# Author: Grok
# Credential-free disposable PostgreSQL fixture for DB-DESIGN-06.
# It starts a private Unix-socket-only cluster, seeds synthetic metadata/rows, and removes
# the cluster in all outcomes. It never reads a DSN or contacts an external service.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
prepared_sql="$repo_root/integration/prepared-security-20261027/007_publish_receipt_primary_key.sql"

if [[ "${1:-}" == '--postgres-bin' && $# -eq 2 ]]; then
  pg_bin="$2"
elif [[ $# -ne 0 ]]; then
  printf 'usage: %s [--postgres-bin /absolute/path/to/postgresql/bin]\n' "$0" >&2
  exit 64
elif [[ -n "${PG_BIN:-}" ]]; then
  pg_bin="$PG_BIN"
elif [[ -x /home/ubuntu/.cache/circles-pg17/root/usr/lib/postgresql/17/bin/initdb ]]; then
  pg_bin=/home/ubuntu/.cache/circles-pg17/root/usr/lib/postgresql/17/bin
elif [[ -x /home/ubuntu/.cache/circles-security-pg17/bin/initdb ]]; then
  pg_bin=/home/ubuntu/.cache/circles-security-pg17/bin
else
  pg_bin=/usr/lib/postgresql/16/bin
fi

for executable in initdb pg_ctl psql; do
  [[ "$executable" == 'psql' ]] && continue
  [[ -x "$pg_bin/$executable" ]] || {
    printf 'FAIL: PostgreSQL executable missing: %s\n' "$pg_bin/$executable" >&2
    exit 1
  }
done
if [[ -n "${PSQL_BIN:-}" ]]; then
  psql_bin="$PSQL_BIN"
elif [[ -x /usr/bin/psql ]]; then
  # libpq client/server protocol compatibility supports this local PG16 client against PG17.
  # Prefer it because the unpacked PG17 package's psql may dynamically bind the host libpq.
  psql_bin=/usr/bin/psql
else
  psql_bin="$pg_bin/psql"
fi
[[ -x "$psql_bin" ]] || {
  printf 'FAIL: PostgreSQL client missing: %s\n' "$psql_bin" >&2
  exit 1
}
[[ -f "$prepared_sql" ]] || {
  printf 'FAIL: prepared SQL not found: %s\n' "$prepared_sql" >&2
  exit 1
}

# The test commands receive no inherited database/provider/signing environment variables.
clean_env=(env -i "PATH=$PATH" "HOME=$HOME" "USER=$(id -un)" LC_ALL=C)
fixture_dir="$(mktemp -d "${TMPDIR:-/tmp}/circles-publish-receipt-key.XXXXXX")"
pgdata="$fixture_dir/data"
socket_dir="$fixture_dir/socket"
port=55437
psql_cmd=("${clean_env[@]}" "$psql_bin" --no-psqlrc -X -h "$socket_dir" -p "$port" -d postgres -v ON_ERROR_STOP=1)

cleanup() {
  local status=$?
  if [[ -f "$pgdata/postmaster.pid" ]]; then
    "${clean_env[@]}" "$pg_bin/pg_ctl" -D "$pgdata" -m immediate -w stop >/dev/null 2>&1 || status=1
  fi
  rm -rf "$fixture_dir" || status=1
  exit "$status"
}
trap cleanup EXIT HUP INT TERM

mkdir -m 700 "$socket_dir"
"${clean_env[@]}" "$pg_bin/initdb" -D "$pgdata" --no-locale --encoding=UTF8 --auth=trust >/dev/null
"${clean_env[@]}" "$pg_bin/pg_ctl" -D "$pgdata" -w start \
  -o "-k '$socket_dir' -p $port -c listen_addresses=''" >/dev/null

server_version="$("${psql_cmd[@]}" -qAtc 'SHOW server_version_num')"
[[ "$server_version" =~ ^1[67][0-9]{4}$ ]] || {
  printf 'FAIL: expected PostgreSQL 16 or 17 fixture binary, got %s\n' "$server_version" >&2
  exit 1
}

# Prove the prepared artifact itself has no persistent DDL/DML verb at statement start.
if grep -Eiq '^[[:space:]]*(ALTER|CREATE|DROP|GRANT|REVOKE|INSERT|UPDATE|DELETE)[[:space:]]+' "$prepared_sql"; then
  printf 'FAIL: prepared preflight contains a persistent DDL/DML statement\n' >&2
  exit 1
fi

"${psql_cmd[@]}" <<'SQL'
CREATE ROLE postgres NOLOGIN;
CREATE ROLE circles_app_runtime NOLOGIN;
CREATE SCHEMA circles_publish AUTHORIZATION postgres;
CREATE TABLE circles_publish."postPublishReceipts" (
  "actorId" bigint NOT NULL,
  "operationId" text NOT NULL,
  "postId" bigint NOT NULL,
  "payloadHash" text NOT NULL
);
ALTER TABLE circles_publish."postPublishReceipts"
  ADD CONSTRAINT "postPublishReceipts_actorId_operationId_key"
  UNIQUE ("actorId", "operationId");
CREATE INDEX post_publish_receipts_post_idx
  ON circles_publish."postPublishReceipts" ("postId");
ALTER TABLE circles_publish."postPublishReceipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_publish."postPublishReceipts" FORCE ROW LEVEL SECURITY;
CREATE POLICY post_publish_receipts_runtime_insert
  ON circles_publish."postPublishReceipts" FOR INSERT TO circles_app_runtime WITH CHECK (true);
CREATE POLICY post_publish_receipts_runtime_select
  ON circles_publish."postPublishReceipts" FOR SELECT TO circles_app_runtime USING (true);
CREATE POLICY post_publish_receipts_runtime_update
  ON circles_publish."postPublishReceipts" FOR UPDATE TO circles_app_runtime USING (true) WITH CHECK (true);
INSERT INTO circles_publish."postPublishReceipts" ("actorId", "operationId", "postId", "payloadHash")
VALUES (1, 'fixture-operation-a', 10, 'fixture-hash-a'),
       (2, 'fixture-operation-b', 20, 'fixture-hash-b');
ALTER TABLE circles_publish."postPublishReceipts" OWNER TO postgres;
SQL

# The preflight is deterministic and returns aggregates/catalog state only. It must identify
# the existing unique index as constraint-backed and stop at the owner-decision gate.
preflight_first="$("${psql_cmd[@]}" -qAt -f "$prepared_sql")"
preflight_second="$("${psql_cmd[@]}" -qAt -f "$prepared_sql")"
[[ "$preflight_first" == "$preflight_second" ]] || {
  printf 'FAIL: read-only preflight was not deterministic on identical synthetic metadata\n' >&2
  exit 1
}
[[ "$preflight_first" == *'owner-decision-required: existing validated UNIQUE uses a constraint-backed index; ADD PRIMARY KEY USING INDEX cannot attach that index, and no primary key is added'* ]] || {
  printf 'FAIL: expected owner-decision gate for a constraint-backed unique index\n' >&2
  exit 1
}
IFS='|' read -r decision owner_name rls_enabled rls_forced policy_count no_primary_key \
  business_unique_count business_unique_name business_columns_not_null business_unique_validated \
  business_index_name business_index_constraint_backed inbound_foreign_key_count receipt_rows \
  actor_id_null_rows operation_id_null_rows complete_business_key_rows \
  distinct_complete_business_key_rows preservation_boundary <<<"$preflight_first"
[[ "$owner_name" == 'postgres' && "$rls_enabled" == 't' && "$rls_forced" == 't' \
   && "$policy_count" == '3' && "$no_primary_key" == 't' \
   && "$business_unique_count" == '1' && "$business_columns_not_null" == 't' \
   && "$business_unique_validated" == 't' && "$business_index_constraint_backed" == 't' \
   && "$inbound_foreign_key_count" == '0' ]] || {
  printf 'FAIL: expected saved owner/RLS/unique-index catalog shape was not reported\n' >&2
  exit 1
}
[[ "$preflight_first" == *'|0|2|0|0|2|2|No DDL was executed.'* ]] || {
  printf 'FAIL: expected aggregate-only result with two complete distinct synthetic business keys\n' >&2
  exit 1
}

# PostgreSQL rejects direct adoption of an index that is already attached to UNIQUE; this
# documents why the preflight does not emit ADD PRIMARY KEY USING INDEX for the saved shape.
if "${psql_cmd[@]}" -c 'ALTER TABLE circles_publish."postPublishReceipts" ADD CONSTRAINT post_publish_receipts_pkey PRIMARY KEY USING INDEX "postPublishReceipts_actorId_operationId_key";' >"$fixture_dir/adoption.out" 2>&1; then
  printf 'FAIL: PostgreSQL unexpectedly adopted an index already attached to UNIQUE\n' >&2
  exit 1
fi
grep -Eqi 'already associated with a constraint' "$fixture_dir/adoption.out" || {
  printf 'FAIL: direct-adoption refusal did not identify the constraint-backed index condition\n' >&2
  exit 1
}
[[ "$("${psql_cmd[@]}" -qAtc "SELECT count(*) FROM pg_catalog.pg_constraint AS c JOIN pg_catalog.pg_class AS r ON r.oid = c.conrelid JOIN pg_catalog.pg_namespace AS n ON n.oid = r.relnamespace WHERE n.nspname = 'circles_publish' AND r.relname = 'postPublishReceipts' AND c.contype = 'p'")" == '0' ]] || {
  printf 'FAIL: failed direct adoption changed the synthetic primary-key state\n' >&2
  exit 1
}

# Recreate only the synthetic target with nullable business columns. The preflight must block
# even when the synthetic data has no nulls, proving catalog nullability is a separate gate.
"${psql_cmd[@]}" <<'SQL'
DROP SCHEMA circles_publish CASCADE;
CREATE SCHEMA circles_publish AUTHORIZATION postgres;
CREATE TABLE circles_publish."postPublishReceipts" (
  "actorId" bigint,
  "operationId" text,
  "postId" bigint NOT NULL,
  "payloadHash" text NOT NULL
);
ALTER TABLE circles_publish."postPublishReceipts"
  ADD CONSTRAINT "postPublishReceipts_actorId_operationId_key"
  UNIQUE ("actorId", "operationId");
ALTER TABLE circles_publish."postPublishReceipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE circles_publish."postPublishReceipts" FORCE ROW LEVEL SECURITY;
CREATE POLICY post_publish_receipts_runtime_insert
  ON circles_publish."postPublishReceipts" FOR INSERT TO circles_app_runtime WITH CHECK (true);
CREATE POLICY post_publish_receipts_runtime_select
  ON circles_publish."postPublishReceipts" FOR SELECT TO circles_app_runtime USING (true);
CREATE POLICY post_publish_receipts_runtime_update
  ON circles_publish."postPublishReceipts" FOR UPDATE TO circles_app_runtime USING (true) WITH CHECK (true);
INSERT INTO circles_publish."postPublishReceipts" ("actorId", "operationId", "postId", "payloadHash")
VALUES (1, 'fixture-operation-c', 30, 'fixture-hash-c');
ALTER TABLE circles_publish."postPublishReceipts" OWNER TO postgres;
SQL
nullable_preflight="$("${psql_cmd[@]}" -qAt -f "$prepared_sql")"
[[ "$nullable_preflight" == *'blocked: actorId/operationId are not both NOT NULL; no primary-key DDL is prepared'* ]] || {
  printf 'FAIL: nullable business-key preflight did not block\n' >&2
  exit 1
}
[[ "$nullable_preflight" == *'|f|t|'* ]] || {
  printf 'FAIL: nullable business-key preflight did not report false nullability gate\n' >&2
  exit 1
}

printf 'PASS: publish receipt primary-key preflight fixture completed on PostgreSQL %s (Unix socket only; synthetic data only).\n' "$server_version"
