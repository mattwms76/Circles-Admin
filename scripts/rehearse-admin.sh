#!/usr/bin/env bash
set -euo pipefail
# NEVER connect to deployment databases: create a new local cluster with no TCP listener.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${POSTGRES_BIN:-/usr/lib/postgresql/16/bin}"
CLUSTER="$(mktemp -d /tmp/circles-admin-rehearsal.XXXXXX)"
cleanup() {
  "$BIN/pg_ctl" -D "$CLUSTER/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$CLUSTER"
}
trap cleanup EXIT
"$BIN/initdb" -D "$CLUSTER/data" -U postgres --auth=trust --no-locale >/dev/null
"$BIN/pg_ctl" -D "$CLUSTER/data" -l "$CLUSTER/server.log" -o "-k $CLUSTER -p 55439 -h ''" start >/dev/null
PSQL=("$BIN/psql" -X -h "$CLUSTER" -p 55439 -U postgres -d postgres -v ON_ERROR_STOP=1)
"${PSQL[@]}" -q -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;'
"${PSQL[@]}" -q -f "$ROOT/fixtures/circles-baseline.sql" >/dev/null
"${PSQL[@]}" -q -f "$ROOT/drizzle/migrations/0001_circles_admin_schema.sql" >/dev/null
"${PSQL[@]}" -q -f "$ROOT/integration/circles-admin-grants.sql" >/dev/null
cd "$ROOT"
REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-admin.ts
