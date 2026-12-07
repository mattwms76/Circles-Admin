#!/usr/bin/env bash
# Author: Grok
set -euo pipefail
# NEVER connect to deployment databases: create a new local cluster with no TCP listener.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
APP_BOUND_NATIVE="${REHEARSE_APP_BOUND_NATIVE:-0}"
PG17_BIN="/home/ubuntu/.cache/circles-pg17/root/usr/lib/postgresql/17/bin"
# Baseline 87a2ac8 source pin for SYNTHETIC testing only. This is NOT the historical
# approved db5ba7c... payload and grants no permission to install/reinstall live.
SOURCE_BUNDLE_SHA256="78bb368e9982ea408abd7e7410f26ec7d12353afacb5219585ff70b718d76f6a"

if [[ "$APP_BOUND_NATIVE" != "0" && "$APP_BOUND_NATIVE" != "1" ]]; then
  echo "REHEARSE_APP_BOUND_NATIVE must be 0 or 1" >&2
  exit 64
fi

# This runs in its own subprocess and does not change the live server environment.
while IFS= read -r KEY; do
  if [[ "$KEY" =~ DATABASE|SUPABASE|JWT|AI_|PROJECT_ID|API_KEY|OAUTH|SECRET|TOKEN|STRIPE|AWS ]]; then
    unset "$KEY"
  fi
done < <(compgen -e)
export VITE_APP_ID="circles-admin-rehearsal"
export CIRCLES_ADMIN_APP_ID="circles-admin-rehearsal"
BIN="${POSTGRES_BIN:-$PG17_BIN}"

if [[ "$APP_BOUND_NATIVE" == "1" ]]; then
  for program in postgres initdb pg_ctl psql; do
    [[ -x "$BIN/$program" ]] || {
      echo "REHEARSE_APP_BOUND_NATIVE=1 requires PostgreSQL 17 $program at POSTGRES_BIN" >&2
      exit 64
    }
  done
  PG_VERSION="$(timeout 10s "$BIN/postgres" --version)"
  [[ "$PG_VERSION" =~ PostgreSQL\)\ 17\. ]] || {
    echo "REHEARSE_APP_BOUND_NATIVE=1 requires PostgreSQL 17, got: $PG_VERSION" >&2
    exit 64
  }
  BUNDLE_HASH="$(sha256sum "$ROOT/integration/circles-admin-security-install.sql" | awk '{print $1}')"
  [[ "$BUNDLE_HASH" == "$SOURCE_BUNDLE_SHA256" ]] || {
    echo "Pinned source installer hash differs; refusing app-bound fixture rehearsal pending review" >&2
    exit 65
  }
fi

source "$ROOT/scripts/rehearsal-shell-cleanup.sh"
CLUSTER=""
rehearsal_install_cleanup_traps rehearsal_cleanup_cluster
CLUSTER="$(mktemp -d /tmp/circles-admin-rehearsal.XXXXXX)"
rehearsal_register_cluster

timeout 30s "$BIN/initdb" -D "$CLUSTER/data" -U fixture_superuser --auth=trust --no-locale --encoding=UTF8 >/dev/null
REHEARSAL_START_ATTEMPTED=1
timeout 30s "$BIN/pg_ctl" -D "$CLUSTER/data" -l "$CLUSTER/server.log" -o "-k $CLUSTER -p 55439 -c listen_addresses=" start >/dev/null
timeout 30s "$BIN/psql" -X -h "$CLUSTER" -p 55439 -U fixture_superuser -d postgres -v ON_ERROR_STOP=1 -q \
  -c 'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;'
LISTEN_ADDRESS="$(timeout 30s "$BIN/psql" -X -h "$CLUSTER" -p 55439 -U fixture_superuser -d postgres -t -A -c 'SHOW listen_addresses')"
[[ -z "$LISTEN_ADDRESS" ]] || { echo "Fixture must not have a TCP listener" >&2; exit 1; }
PSQL=("$BIN/psql" -X -h "$CLUSTER" -p 55439 -U postgres -d postgres -v ON_ERROR_STOP=1)
run_psql() {
  timeout 90s "${PSQL[@]}" "$@"
}
run_rehearsal() {
  timeout 300s env REHEARSAL_SOCKET="$CLUSTER" REHEARSE_APP_BOUND_NATIVE="$APP_BOUND_NATIVE" \
    pnpm exec tsx "$@"
}
run_psql -q -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;'
run_psql -q -f "$ROOT/fixtures/circles-current-schema.sql" >/dev/null
run_psql -q -f "$ROOT/fixtures/supabase-auth.sql" >/dev/null
# Owner matches verified Supabase postgres: not SUPERUSER, but CREATEROLE/BYPASSRLS.
cd "$ROOT"
if [[ "${REHEARSE_LEGACY_REPORT_RETIREMENT:-0}" == "1" ]]; then
  # Harmless owner-owned fixture, never production; verify exact helper cleanup.
  run_psql -q -c 'CREATE SCHEMA circles_admin; CREATE FUNCTION circles_admin.native_report_review_allowed(uuid,text,text,integer) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,circles_admin,circles_app AS $$ SELECT false $$;'
  echo 'Synthetic obsolete report helper seeded before atomic installation.'
fi

if [[ "$APP_BOUND_NATIVE" == "1" ]]; then
  # Fixture-only successor rehearsal: immutable baseline bundle, then exactly 004.
  run_psql -q -f "$ROOT/integration/circles-admin-security-install.sql" >/dev/null
  run_psql -q -f "$ROOT/integration/prepared-security-20261027/004_native_application_binding.sql" >/dev/null
  # Current durable-session reads require 0012's narrow source-identity lookup;
  # its covering index requires 0004. Keep all existing artifacts separate.
  run_psql -q -f "$ROOT/drizzle/migrations/0004_admin_review_handoffs.sql" >/dev/null
  run_psql -q -f "$ROOT/drizzle/migrations/0009_admin_review_assignment.sql" >/dev/null
  run_psql -q -f "$ROOT/drizzle/migrations/0012_admin_source_identity_boundary.sql" >/dev/null
  # Local-only source alignment: stage exactly four current MOBILE_SCHEMA child
  # indexes in this Unix-socket fixture, never through an applied-live history.
  run_rehearsal scripts/rehearse-source-mobile-child-index-stage.ts
  echo "App-bound fixture catalog prepared with PostgreSQL 17: $PG_VERSION"
else
  if [[ "${REHEARSE_SECURITY_BUNDLE:-0}" == "1" ]]; then
    run_psql -q -f "$ROOT/integration/circles-admin-security-install.sql" >/dev/null
  else
    run_psql -q -f "$ROOT/integration/circles-admin-runtime-preflight.sql" >/dev/null
    run_psql -q -f "$ROOT/drizzle/migrations/0001_circles_admin_schema.sql" >/dev/null
    run_psql -q -f "$ROOT/integration/circles-admin-grants.sql" >/dev/null
    run_psql -q -f "$ROOT/integration/circles-admin-parity-grants.sql" >/dev/null
    run_psql -q -f "$ROOT/drizzle/migrations/0002_supabase_admin_security.sql" >/dev/null
    run_psql -q -f "$ROOT/drizzle/migrations/0003_native_executor_sealing.sql" >/dev/null
    run_psql -q -f "$ROOT/drizzle/migrations/0005_admin_runtime_boundary.sql" >/dev/null
    run_psql -q -f "$ROOT/drizzle/migrations/0006_admin_scoped_read_authority.sql" >/dev/null
  fi
  LEGACY_NATIVE_STATE="$(run_psql -t -A -c "SELECT (EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname='native_require_actor' AND p.pronargs=3) AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='circles_admin' AND p.proname='native_require_actor' AND p.pronargs=4))::text")"
  [[ "$LEGACY_NATIVE_STATE" == "true" ]] || {
    echo "Legacy fixture catalog did not retain the expected unbound-native boundary" >&2
    exit 65
  }
  echo "Legacy fixture catalog is intentionally native-unready for the current app-bound API; no current source-runtime rehearsal was run."
  exit 0
fi

# Every source-runtime proof below requires 004's app-bound successor signatures.
run_rehearsal scripts/rehearse-admin.ts
run_rehearsal scripts/rehearse-parity.ts
run_rehearsal scripts/rehearse-supabase.ts
if [[ "${REHEARSE_PHASE01:-0}" == "1" ]]; then
  run_rehearsal scripts/rehearse-scoped-reads.ts
  run_rehearsal scripts/rehearse-audit-asof.ts
  run_rehearsal scripts/rehearse-session-app-boundary.ts
fi
if [[ "${REHEARSE_FEATURE_READER:-0}" == "1" ]]; then
  run_psql -q -f "$ROOT/integration/circles-mobile-feature-reader.sql" >/dev/null
  run_rehearsal scripts/rehearse-feature-reader.ts
fi
if [[ "${REHEARSE_ADMIN_ENHANCEMENTS:-0}" == "1" ]]; then
  # Handoff/assignment/identity prerequisites were installed before core probes.
  run_rehearsal scripts/rehearse-review-handoffs.ts
  run_rehearsal scripts/rehearse-admin-enhancements.ts
fi
