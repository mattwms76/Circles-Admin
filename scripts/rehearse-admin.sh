#!/usr/bin/env bash
set -euo pipefail
# NEVER connect to deployment databases: create a new local cluster with no TCP listener.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=lib/fixture-postgres.sh
source "$ROOT/scripts/lib/fixture-postgres.sh"
APP_BOUND_NATIVE="${REHEARSE_APP_BOUND_NATIVE:-0}"

if [[ "$APP_BOUND_NATIVE" != "0" && "$APP_BOUND_NATIVE" != "1" ]]; then
  echo "REHEARSE_APP_BOUND_NATIVE must be 0 or 1" >&2
  exit 64
fi

# This runs in its own subprocess and does not change the live server environment.
fixture_scrub_env
fixture_resolve_bin

if [[ "$APP_BOUND_NATIVE" == "1" ]]; then
  fixture_require_pg17
fi

trap fixture_stop_cluster EXIT
fixture_start_cluster
fixture_load_base_schema
# Owner matches verified Supabase postgres: not SUPERUSER, but CREATEROLE/BYPASSRLS.
cd "$ROOT"
if [[ "${REHEARSE_LEGACY_REPORT_RETIREMENT:-0}" == "1" ]]; then
  # Harmless owner-owned fixture, never production; verify exact helper cleanup.
  run_psql -q -c 'CREATE SCHEMA circles_admin; CREATE FUNCTION circles_admin.native_report_review_allowed(uuid,text,text,integer) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,circles_admin,circles_app AS $$ SELECT false $$;'
  echo 'Synthetic obsolete report helper seeded before atomic installation.'
fi

if [[ "$APP_BOUND_NATIVE" == "1" ]]; then
  fixture_load_app_bound
  echo "App-bound fixture catalog prepared with PostgreSQL 17: $FIXTURE_PG_VERSION"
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
# Teen/Adult separation rehearsal (assumed ageSpace contract; fixture only).
run_rehearsal scripts/rehearse-age-space.ts
if [[ "${REHEARSE_FEATURE_READER:-0}" == "1" ]]; then
  run_psql -q -f "$ROOT/integration/circles-mobile-feature-reader.sql" >/dev/null
  run_rehearsal scripts/rehearse-feature-reader.ts
fi
if [[ "${REHEARSE_ADMIN_ENHANCEMENTS:-0}" == "1" ]]; then
  run_psql -q -f "$ROOT/drizzle/migrations/0004_admin_review_handoffs.sql" >/dev/null
  run_psql -q -f "$ROOT/drizzle/migrations/0009_review_handoff_restrict.sql" >/dev/null
  run_rehearsal scripts/rehearse-review-handoffs.ts
  run_rehearsal scripts/rehearse-admin-enhancements.ts
fi
