#!/usr/bin/env bash
# Author: Grok
# Offline runtime-boundary rehearsal only. It starts disposable PostgreSQL 17
# clusters on private Unix sockets, uses reviewed fixtures, and strips ambient
# deployment/provider credentials before every local assertion.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${POSTGRES_BIN:-/usr/lib/postgresql/17/bin}"
PORT="${RUNTIME_BOUNDARY_PORT:-55479}"
PRECHECK="$ROOT/integration/circles-admin-runtime-preflight.sql"

while IFS= read -r KEY; do
  if [[ "$KEY" =~ DATABASE|SUPABASE|JWT|AI_|PROJECT_ID|API_KEY|OAUTH|SECRET|TOKEN|STRIPE|AWS ]]; then
    unset "$KEY"
  fi
done < <(compgen -e)
export VITE_APP_ID="circles-admin-runtime-boundary-rehearsal"

if [[ ! -x "$BIN/postgres" || ! -x "$BIN/initdb" || ! -x "$BIN/pg_ctl" || ! -x "$BIN/psql" ]]; then
  echo "PostgreSQL 17 binaries are required under POSTGRES_BIN or $BIN" >&2
  exit 2
fi
VERSION="$(timeout 10s "$BIN/postgres" --version)"
[[ "$VERSION" =~ PostgreSQL\)\ 17\. ]] || { echo 'PostgreSQL17 is required' >&2; exit 64; }

CLUSTER=""
BUNDLE=""
PSQL=()
source "$ROOT/scripts/rehearsal-shell-cleanup.sh"

cleanup_cluster() {
  rehearsal_cleanup_cluster
}

cleanup() {
  if cleanup_cluster; then
    :
  else
    echo "CLEANUP retained runtime fixture bundle: $BUNDLE" >&2
    return 1
  fi
  [[ -z "$BUNDLE" ]] || rm -f "$BUNDLE"
}
rehearsal_install_cleanup_traps cleanup

start_cluster() {
  cleanup_cluster
  CLUSTER="$(mktemp -d /tmp/circles-admin-runtime-boundary.XXXXXX)"
  rehearsal_register_cluster
  "$BIN/initdb" -D "$CLUSTER/data" -U fixture_superuser --auth=trust --no-locale --encoding=UTF8 >/dev/null
  REHEARSAL_START_ATTEMPTED=1
  "$BIN/pg_ctl" -D "$CLUSTER/data" -l "$CLUSTER/server.log" -o "-k $CLUSTER -p $PORT -h ''" start >/dev/null
  "$BIN/psql" -X -h "$CLUSTER" -p "$PORT" -U fixture_superuser -d postgres -v ON_ERROR_STOP=1 -q \
    -c 'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres;'
  PSQL=("$BIN/psql" -X -h "$CLUSTER" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
  "${PSQL[@]}" -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;'
  "${PSQL[@]}" -f "$ROOT/fixtures/circles-current-schema.sql" >/dev/null
  "${PSQL[@]}" -f "$ROOT/fixtures/supabase-auth.sql" >/dev/null
}

# Build a temporary reviewed-equivalent one-outer-transaction rehearsal payload.
# This harness intentionally does not update the parent-owned production bundle.
BUNDLE="$(mktemp /tmp/circles-admin-runtime-boundary-bundle.XXXXXX.sql)"
{
  echo "BEGIN;"
  for source in \
    integration/circles-admin-runtime-preflight.sql \
    drizzle/migrations/0001_circles_admin_schema.sql \
    integration/circles-admin-grants.sql \
    integration/circles-admin-parity-grants.sql \
    drizzle/migrations/0002_supabase_admin_security.sql \
    drizzle/migrations/0003_native_executor_sealing.sql \
    drizzle/migrations/0005_admin_runtime_boundary.sql; do
    sed -e '/^BEGIN;$/d' -e '/^COMMIT;$/d' "$ROOT/$source"
  done
  echo "COMMIT;"
} > "$BUNDLE"

assert_dirty_abort() {
  local label="$1"
  local setup="$2"
  local super_setup="${3:-}"
  start_cluster
  "${PSQL[@]}" -c 'CREATE SCHEMA circles_admin AUTHORIZATION postgres;'
  "${PSQL[@]}" <<SQL
$setup
SQL
  if [[ -n "$super_setup" ]]; then
    "$BIN/psql" -X -h "$CLUSTER" -p "$PORT" -U fixture_superuser -d postgres \
      -v ON_ERROR_STOP=1 -q -c "$super_setup"
  fi
  if "${PSQL[@]}" -f "$BUNDLE" >/dev/null 2>&1; then
    echo "Dirty runtime case unexpectedly installed: $label" >&2
    exit 1
  fi
  local facts
  facts="$("${PSQL[@]}" -t -A -F '|' -c "
    SELECT
      (NOT has_table_privilege('circles_admin_runtime', 'circles_app.users', 'SELECT'))::text,
      (NOT has_schema_privilege('circles_admin_runtime', 'circles_admin', 'USAGE'))::text,
      (to_regclass('circles_admin.operators') IS NULL)::text
  ")"
  if [[ "$facts" != "true|true|true" ]]; then
    echo "Dirty runtime rejection was not pre-grant atomic for $label: $facts" >&2
    exit 1
  fi
  echo "PASS dirty preflight: $label"
}

# Attribute, direct incoming, outgoing, and transitive paths all abort before any
# first-install source/control-plane grant. The pre-created empty schema makes the
# PostgreSQL 16/17 creator edge verifiable without creating operator records.
assert_dirty_abort "unsafe CREATEROLE attribute" '
  CREATE ROLE circles_admin_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB CREATEROLE NOREPLICATION NOBYPASSRLS;'
assert_dirty_abort "unapproved direct incoming member" '
  CREATE ROLE circles_admin_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  CREATE ROLE runtime_direct_probe NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  GRANT circles_admin_runtime TO runtime_direct_probe WITH ADMIN FALSE, INHERIT FALSE, SET FALSE;'
assert_dirty_abort "outgoing membership" '
  CREATE ROLE circles_admin_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  CREATE ROLE runtime_parent_probe NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  GRANT runtime_parent_probe TO circles_admin_runtime WITH ADMIN FALSE, INHERIT FALSE, SET FALSE;'
assert_dirty_abort "transitive incoming membership" '
  CREATE ROLE circles_admin_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;' \
  'CREATE ROLE runtime_transitive_probe NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
   GRANT postgres TO runtime_transitive_probe WITH ADMIN FALSE, INHERIT FALSE, SET FALSE;'

# An already created exact runtime role with PostgreSQL 16/17's sole schema-owner
# creator edge succeeds. The TypeScript portion then exercises 0005 against it.
start_cluster
"${PSQL[@]}" -c 'CREATE SCHEMA circles_admin AUTHORIZATION postgres; CREATE ROLE circles_admin_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;'
"${PSQL[@]}" -f "$BUNDLE" >/dev/null
REHEARSAL_SOCKET="$CLUSTER" \
REHEARSAL_PORT="$PORT" \
pnpm --dir "$ROOT" exec tsx "$ROOT/scripts/rehearse-runtime-boundary.ts"

# Upgrade-only proof: a legacy owner row exists before 0005, then remains byte-for-
# byte equivalent across the additive migration. This uses the identical reviewed
# fixtures but intentionally does not call the new first-owner routine.
start_cluster
"${PSQL[@]}" -f "$PRECHECK" >/dev/null
"${PSQL[@]}" -f "$ROOT/drizzle/migrations/0001_circles_admin_schema.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/integration/circles-admin-grants.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/integration/circles-admin-parity-grants.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/drizzle/migrations/0002_supabase_admin_security.sql" >/dev/null
"${PSQL[@]}" -f "$ROOT/drizzle/migrations/0003_native_executor_sealing.sql" >/dev/null
"${PSQL[@]}" <<'SQL'
INSERT INTO circles_app.users ("openId",name,email,role)
VALUES ('legacy-owner-source','Legacy Owner Source','legacy-source@example.invalid','user');
INSERT INTO circles_admin.operators (id,name,email,open_id,role,status,created_at)
VALUES ('10000000-0000-4000-8000-000000000001','Legacy Owner','legacy-owner@example.invalid',
        'legacy-owner-source','owner','active','2026-01-02T03:04:05Z');
SQL
before="$("${PSQL[@]}" -t -A -F '|' -c "SELECT id::text,name,email,open_id,role,status,created_at::text FROM circles_admin.operators WHERE role='owner' LIMIT 1")"
"${PSQL[@]}" -f "$ROOT/drizzle/migrations/0005_admin_runtime_boundary.sql" >/dev/null
after="$("${PSQL[@]}" -t -A -F '|' -c "SELECT id::text,name,email,open_id,role,status,created_at::text FROM circles_admin.operators WHERE role='owner' LIMIT 1")"
if [[ "$before" != "$after" ]]; then
  echo "Existing owner record changed across additive 0005 migration" >&2
  exit 1
fi
echo "PASS additive upgrade preserves legacy owner record"
