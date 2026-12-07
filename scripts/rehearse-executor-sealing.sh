#!/usr/bin/env bash
# Author: Grok
# Offline legacy executor-sealing rehearsal only. It creates disposable PostgreSQL 17
# clusters on private Unix sockets, strips ambient credentials, and uses only
# synthetic fixture rows.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${POSTGRES_BIN:-/usr/lib/postgresql/17/bin}"
BUNDLE="$ROOT/integration/circles-admin-security-install.sql"
PORT="${EXECUTOR_SEALING_PORT:-55469}"

while IFS= read -r KEY; do
  if [[ "$KEY" =~ DATABASE|SUPABASE|JWT|AI_|PROJECT_ID|API_KEY|OAUTH|SECRET|TOKEN|STRIPE|AWS ]]; then
    unset "$KEY"
  fi
done < <(compgen -e)
export VITE_APP_ID="circles-admin-executor-sealing-rehearsal"

if [[ ! -x "$BIN/postgres" || ! -x "$BIN/initdb" || ! -x "$BIN/pg_ctl" || ! -x "$BIN/psql" ]]; then
  echo "PostgreSQL 17 binaries are required under POSTGRES_BIN or $BIN" >&2
  exit 2
fi
VERSION="$(timeout 10s "$BIN/postgres" --version)"
[[ "$VERSION" =~ PostgreSQL\)\ 17\. ]] || { echo 'PostgreSQL17 is required' >&2; exit 64; }
if [[ "$(sha256sum "$BUNDLE" | awk '{print $1}')" != '78bb368e9982ea408abd7e7410f26ec7d12353afacb5219585ff70b718d76f6a' ]]; then
  echo "Pinned baseline source bundle changed; fresh synthetic review required, never regenerate history." >&2
  exit 2
fi

CLUSTER=""
PSQL=()
source "$ROOT/scripts/rehearsal-shell-cleanup.sh"

cleanup_cluster() {
  rehearsal_cleanup_cluster
}
rehearsal_install_cleanup_traps cleanup_cluster

start_cluster() {
  CLUSTER="$(mktemp -d /tmp/circles-admin-executor-sealing.XXXXXX)"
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

# Exact one-outer-transaction bundle must reject a dirty retained SET member
# before 0001 can commit its schema or the parity source privileges.
start_cluster
"${PSQL[@]}" <<'SQL'
CREATE ROLE circles_admin_native_executor NOLOGIN NOSUPERUSER NOCREATEROLE NOINHERIT NOBYPASSRLS;
CREATE ROLE executor_dirty_set_probe LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT circles_admin_native_executor TO executor_dirty_set_probe
  WITH ADMIN FALSE, INHERIT FALSE, SET TRUE;
SQL
if "${PSQL[@]}" -f "$BUNDLE" >/dev/null 2>&1; then
  echo "Dirty executor SET membership unexpectedly installed the exact bundle" >&2
  exit 1
fi
atomic_facts="$("${PSQL[@]}" -t -A -F '|' -c "
  SELECT
    (to_regnamespace('circles_admin') IS NULL)::text,
    (NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='circles_admin_runtime'))::text,
    (NOT pg_catalog.has_column_privilege('circles_admin_native_executor', 'circles_app.memberships', 'role', 'UPDATE'))::text
")"
if [[ "$atomic_facts" != "true|true|true" ]]; then
  echo "Dirty bundle rejection was not atomic: $atomic_facts" >&2
  exit 1
fi
echo "DIRTY_ABORT_ASSERTIONS=3"
cleanup_cluster

# The second cluster is clean and is handed to the TypeScript probe for a real
# native call and independent post-install guard drift checks.
start_cluster
"${PSQL[@]}" -f "$BUNDLE" >/dev/null
REHEARSAL_SOCKET="$CLUSTER" \
REHEARSAL_PORT="$PORT" \
REHEARSAL_ROOT="$ROOT" \
pnpm --dir "$ROOT" exec tsx "$ROOT/scripts/rehearse-executor-sealing.ts"
