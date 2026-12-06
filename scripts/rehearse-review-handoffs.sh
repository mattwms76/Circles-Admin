#!/usr/bin/env bash
set -euo pipefail
# Runs only the review-handoff rehearsal against a disposable PostgreSQL 17
# cluster with no TCP listener. It applies the same installers, in the same
# order, as rehearse-admin.sh's non-app-bound path, then handoff migrations (0013 is rehearsed inside TypeScript to prove old rows), so the
# handoff checks run against the real grants instead of mocks.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BIN="${POSTGRES_BIN:-/usr/lib/postgresql/17/bin}"

[[ "$#" == "0" ]] || { echo "This runner creates its own synthetic cluster and accepts no target/DSN arguments" >&2; exit 64; }
while IFS= read -r KEY; do
  if [[ "$KEY" =~ ^PG|DATABASE|SUPABASE|JWT|OPENAI|API_KEY|OAUTH|SECRET|TOKEN|STRIPE|AWS|PASSWORD|CREDENTIAL|SIGNING|PROVIDER|SESSION|COOKIE|APP_ID|PROJECT_ID|^ADMIN_|^REHEARSAL_ ]]; then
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
PORT=$((20000 + RANDOM))
: > "$CLUSTER/empty-pgpass"
: > "$CLUSTER/empty-pgservice"
chmod 600 "$CLUSTER/empty-pgpass" "$CLUSTER/empty-pgservice"
export PGPASSFILE="$CLUSTER/empty-pgpass" PGSERVICEFILE="$CLUSTER/empty-pgservice"
echo "FIXTURE owned PostgreSQL 17 socket=$CLUSTER port=$PORT (no TCP listener)"

timeout 30s "$BIN/initdb" -D "$CLUSTER/data" -U fixture_superuser --auth=trust --no-locale --encoding=UTF8 >/dev/null
REHEARSAL_START_ATTEMPTED=1
timeout 30s "$BIN/pg_ctl" -D "$CLUSTER/data" -l "$CLUSTER/server.log" -o "-k $CLUSTER -p $PORT -c listen_addresses=" start >/dev/null
# The bootstrap role creates the owner; every installer then runs as that owner,
# which must be a non-superuser with CREATEROLE and BYPASSRLS.
BOOTSTRAP=("$BIN/psql" -X -h "$CLUSTER" -p "$PORT" -U fixture_superuser -d postgres -v ON_ERROR_STOP=1)
PSQL=("$BIN/psql" -X -h "$CLUSTER" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1)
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
run_psql -q -f "$ROOT/drizzle/migrations/0012_admin_source_identity_boundary.sql" >/dev/null

cd "$ROOT"
# The rehearsals share this cluster. Each one creates its own random ids and
# removes them afterwards, so they do not depend on each other's rows.
REHEARSAL_SCRIPTS=(scripts/rehearse-review-handoffs.ts scripts/rehearse-step-up-window.ts)
for script in "${REHEARSAL_SCRIPTS[@]}"; do
  timeout --kill-after=5s 300s env REHEARSAL_SOCKET="$CLUSTER" REHEARSAL_PORT="$PORT" node "$ROOT/node_modules/tsx/dist/cli.mjs" "$script"
done
