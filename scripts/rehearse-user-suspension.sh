#!/usr/bin/env bash
set -euo pipefail
# BLOCKED: needs the approved sealed-executor bundle that owns the 0011 routines.
# Do not treat a pass here as approval of the change. See the pull request.
# Platform suspension rehearsal on a disposable PostgreSQL 17 cluster with no TCP
# listener. Follows the app-bound path the live native operations require:
# fixture catalog, the approved immutable installer bundle (hash-checked), the
# app-bound successor 004, rehearsal-only app safety tables, then migration 0011.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${POSTGRES_BIN:-/usr/lib/postgresql/17/bin}"
APPROVED_BUNDLE_SHA256="db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5"

while IFS= read -r KEY; do
  if [[ "$KEY" =~ DATABASE|SUPABASE|JWT|OPENAI|API_KEY|OAUTH|SECRET|TOKEN|STRIPE|AWS ]]; then
    unset "$KEY"
  fi
done < <(compgen -e)
export VITE_APP_ID="circles-admin-rehearsal"
export MANUS_PROJECT_ID="circles-admin-rehearsal"

for program in postgres initdb pg_ctl psql; do
  [[ -x "$BIN/$program" ]] || { echo "Missing PostgreSQL 17 $program at $BIN" >&2; exit 64; }
done
PG_VERSION="$(timeout 10s "$BIN/postgres" --version)"
[[ "$PG_VERSION" =~ PostgreSQL\)\ 17\. ]] || { echo "Requires PostgreSQL 17, got: $PG_VERSION" >&2; exit 64; }
BUNDLE_HASH="$(sha256sum "$ROOT/integration/circles-admin-security-install.sql" | awk '{print $1}')"
[[ "$BUNDLE_HASH" == "$APPROVED_BUNDLE_SHA256" ]] || {
  echo "Approved immutable installer hash differs; refusing app-bound rehearsal" >&2; exit 65; }

CLUSTER="$(mktemp -d /tmp/circles-admin-rehearsal.XXXXXX)"
cleanup() {
  timeout 30s "$BIN/pg_ctl" -D "$CLUSTER/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$CLUSTER"
}
trap cleanup EXIT

timeout 30s "$BIN/initdb" -D "$CLUSTER/data" -U fixture_superuser --auth=trust --no-locale --encoding=UTF8 >/dev/null
timeout 30s "$BIN/pg_ctl" -D "$CLUSTER/data" -l "$CLUSTER/server.log" -o "-k $CLUSTER -p 55439 -c listen_addresses=" start >/dev/null
BOOTSTRAP=("$BIN/psql" -X -h "$CLUSTER" -p 55439 -U fixture_superuser -d postgres -v ON_ERROR_STOP=1)
PSQL=("$BIN/psql" -X -h "$CLUSTER" -p 55439 -U postgres -d postgres -v ON_ERROR_STOP=1)
run_psql() { timeout 90s "${PSQL[@]}" "$@"; }

LISTEN_ADDRESS="$(timeout 30s "${BOOTSTRAP[@]}" -t -A -c 'SHOW listen_addresses')"
[[ -z "$LISTEN_ADDRESS" ]] || { echo "Fixture must not have a TCP listener" >&2; exit 1; }

timeout 90s "${BOOTSTRAP[@]}" -q -c 'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;'
timeout 90s "${BOOTSTRAP[@]}" -q -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;'
run_psql -q -f "$ROOT/fixtures/circles-current-schema.sql" >/dev/null
run_psql -q -f "$ROOT/fixtures/supabase-auth.sql" >/dev/null
run_psql -q -f "$ROOT/integration/circles-admin-security-install.sql" >/dev/null
run_psql -q -f "$ROOT/integration/prepared-security-20261027/004_native_application_binding.sql" >/dev/null
run_psql -q -f "$ROOT/fixtures/rehearsal-safety-tables.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0011_admin_user_suspension.sql" >/dev/null

cd "$ROOT"
timeout 300s env REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-user-suspension.ts
