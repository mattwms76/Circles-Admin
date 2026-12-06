#!/usr/bin/env bash
set -euo pipefail
# Runs only the review-handoff rehearsal against a disposable PostgreSQL 17
# cluster with no TCP listener. It applies the same installers, in the same
# order, as rehearse-admin.sh's non-app-bound path, then migration 0004, so the
# handoff checks run against the real grants instead of mocks.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${POSTGRES_BIN:-/usr/lib/postgresql/17/bin}"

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

source "$ROOT/scripts/rehearsal-shell-cleanup.sh"
CLUSTER=""
rehearsal_install_cleanup_traps rehearsal_cleanup_cluster
CLUSTER="$(mktemp -d /tmp/circles-admin-rehearsal.XXXXXX)"
rehearsal_register_cluster

timeout 30s "$BIN/initdb" -D "$CLUSTER/data" -U fixture_superuser --auth=trust --no-locale --encoding=UTF8 >/dev/null
REHEARSAL_START_ATTEMPTED=1
timeout 30s "$BIN/pg_ctl" -D "$CLUSTER/data" -l "$CLUSTER/server.log" -o "-k $CLUSTER -p 55439 -c listen_addresses=" start >/dev/null
# The bootstrap role creates the owner; every installer then runs as that owner,
# which must be a non-superuser with CREATEROLE and BYPASSRLS.
BOOTSTRAP=("$BIN/psql" -X -h "$CLUSTER" -p 55439 -U fixture_superuser -d postgres -v ON_ERROR_STOP=1)
PSQL=("$BIN/psql" -X -h "$CLUSTER" -p 55439 -U postgres -d postgres -v ON_ERROR_STOP=1)
run_psql() { timeout 90s "${PSQL[@]}" "$@"; }

LISTEN_ADDRESS="$(timeout 30s "${BOOTSTRAP[@]}" -t -A -c 'SHOW listen_addresses')"
[[ -z "$LISTEN_ADDRESS" ]] || { echo "Fixture must not have a TCP listener" >&2; exit 1; }

timeout 90s "${BOOTSTRAP[@]}" -q -c 'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;'
timeout 90s "${BOOTSTRAP[@]}" -q -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;'
run_psql -q -f "$ROOT/fixtures/circles-current-schema.sql" >/dev/null
run_psql -q -f "$ROOT/fixtures/supabase-auth.sql" >/dev/null
run_psql -q -f "$ROOT/integration/circles-admin-runtime-preflight.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0001_circles_admin_schema.sql" >/dev/null
run_psql -q -f "$ROOT/integration/circles-admin-grants.sql" >/dev/null
run_psql -q -f "$ROOT/integration/circles-admin-parity-grants.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0002_supabase_admin_security.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0003_native_executor_sealing.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0005_admin_runtime_boundary.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0006_admin_scoped_read_authority.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0004_admin_review_handoffs.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0009_admin_review_assignment.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0010_admin_step_up_windows.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0007_admin_session_retention.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0008_admin_shared_saved_views.sql" >/dev/null
run_psql -q -f "$ROOT/fixtures/rehearsal-safety-tables.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0011_admin_user_suspension.sql" >/dev/null
run_psql -q -f "$ROOT/drizzle/migrations/0012_admin_source_identity_boundary.sql" >/dev/null
cd "$ROOT"
timeout 300s env REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-admin-audit.ts
