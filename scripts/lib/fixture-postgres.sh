#!/usr/bin/env bash
# Shared helpers for every disposable-PostgreSQL rehearsal. SOURCE this file; it
# never runs anything by itself. The fixture is ALWAYS a brand-new local cluster
# in /tmp with no TCP listener: it cannot reach, and is never given, any real or
# remote database. Used by scripts/rehearse-admin.sh and scripts/fixture-postgres.sh.
#
# Requires: ROOT (repository root). Provides: BIN, CLUSTER, PSQL, run_psql,
# run_rehearsal and the fixture_* functions below.

APPROVED_BUNDLE_SHA256="db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5"
PG17_BIN_DEFAULT="/home/ubuntu/.cache/circles-pg17/root/usr/lib/postgresql/17/bin"
FIXTURE_PORT=55439

# Remove anything that could carry a real credential or DSN into the fixture.
fixture_scrub_env() {
  local key
  while IFS= read -r key; do
    if [[ "$key" =~ DATABASE|SUPABASE|JWT|OPENAI|API_KEY|OAUTH|SECRET|TOKEN|STRIPE|AWS ]]; then
      unset "$key"
    fi
  done < <(compgen -e)
  export VITE_APP_ID="circles-admin-rehearsal"
  export MANUS_PROJECT_ID="circles-admin-rehearsal"
}

fixture_resolve_bin() {
  BIN="${POSTGRES_BIN:-$PG17_BIN_DEFAULT}"
}

# $1 = "1" requires PostgreSQL 17 binaries and the approved installer hash.
fixture_require_pg17() {
  local program PG_VERSION BUNDLE_HASH
  for program in postgres initdb pg_ctl psql; do
    [[ -x "$BIN/$program" ]] || {
      echo "PostgreSQL 17 $program was not found at POSTGRES_BIN ($BIN)" >&2
      return 64
    }
  done
  PG_VERSION="$(timeout 10s "$BIN/postgres" --version)"
  [[ "$PG_VERSION" =~ PostgreSQL\)\ 17\. ]] || {
    echo "PostgreSQL 17 is required, got: $PG_VERSION" >&2
    return 64
  }
  BUNDLE_HASH="$(sha256sum "$ROOT/integration/circles-admin-security-install.sql" | awk '{print $1}')"
  [[ "$BUNDLE_HASH" == "$APPROVED_BUNDLE_SHA256" ]] || {
    echo "Approved immutable installer hash differs; refusing app-bound fixture rehearsal" >&2
    return 65
  }
  FIXTURE_PG_VERSION="$PG_VERSION"
}

fixture_stop_cluster() {
  [[ -n "${CLUSTER:-}" ]] || return 0
  timeout 30s "$BIN/pg_ctl" -D "$CLUSTER/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$CLUSTER"
}

fixture_start_cluster() {
  CLUSTER="$(mktemp -d /tmp/circles-admin-rehearsal.XXXXXX)"
  timeout 30s "$BIN/initdb" -D "$CLUSTER/data" -U fixture_superuser --auth=trust --no-locale --encoding=UTF8 >/dev/null
  timeout 30s "$BIN/pg_ctl" -D "$CLUSTER/data" -l "$CLUSTER/server.log" -o "-k $CLUSTER -p $FIXTURE_PORT -c listen_addresses=" start >/dev/null
  timeout 30s "$BIN/psql" -X -h "$CLUSTER" -p "$FIXTURE_PORT" -U fixture_superuser -d postgres -v ON_ERROR_STOP=1 -q \
    -c 'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;'
  local listen
  listen="$(timeout 30s "$BIN/psql" -X -h "$CLUSTER" -p "$FIXTURE_PORT" -U fixture_superuser -d postgres -t -A -c 'SHOW listen_addresses')"
  [[ -z "$listen" ]] || { echo "Fixture must not have a TCP listener" >&2; return 1; }
  PSQL=("$BIN/psql" -X -h "$CLUSTER" -p "$FIXTURE_PORT" -U postgres -d postgres -v ON_ERROR_STOP=1)
}

run_psql() {
  timeout 90s "${PSQL[@]}" "$@"
}

# Runs a TypeScript rehearsal against the fixture (no package-manager needed).
run_rehearsal() {
  timeout 300s env REHEARSAL_SOCKET="$CLUSTER" REHEARSE_APP_BOUND_NATIVE="${APP_BOUND_NATIVE:-1}" \
    "$ROOT/node_modules/.bin/tsx" "$@"
}

fixture_load_base_schema() {
  run_psql -q -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;'
  run_psql -q -f "$ROOT/fixtures/circles-current-schema.sql" >/dev/null
  run_psql -q -f "$ROOT/fixtures/supabase-auth.sql" >/dev/null
}

# Fixture-only successor stack, in the exact order the reviewed artifacts apply:
# immutable installer, 004, source child indexes, the ASSUMED ageSpace columns
# (never a real database), then the numbered migrations the console needs.
fixture_load_app_bound() {
  run_psql -q -f "$ROOT/integration/circles-admin-security-install.sql" >/dev/null
  run_psql -q -f "$ROOT/integration/prepared-security-20261027/004_native_application_binding.sql" >/dev/null
  # Local-only source alignment: stage exactly four current MOBILE_SCHEMA child
  # indexes in this Unix-socket fixture, never through an applied-live history.
  (cd "$ROOT" && run_rehearsal scripts/rehearse-source-mobile-child-index-stage.ts)
  # Existing rehearsals seed rows without an ageSpace, so give the fixture columns
  # an 'adult' default here; age-space rehearsals/tests set explicit values.
  run_psql -q -f "$ROOT/integration/proposed-mobile-age-space.sql" >/dev/null
  run_psql -q -c 'ALTER TABLE circles_app.profiles ALTER COLUMN "ageSpace" SET DEFAULT '"'"'adult'"'"'; ALTER TABLE circles_app.circles ALTER COLUMN "ageSpace" SET DEFAULT '"'"'adult'"'"';'
  run_psql -q -f "$ROOT/drizzle/migrations/0007_age_space_read_grants.sql" >/dev/null
  # Digest column is idempotent after the approved installer; the archive table
  # backs moderation removals; 0011 puts the age-space guards inside native_*.
  run_psql -q -f "$ROOT/drizzle/migrations/0008_audit_request_digest.sql" >/dev/null
  run_psql -q -f "$ROOT/drizzle/migrations/0010_moderation_evidence_archive.sql" >/dev/null
  run_psql -q -f "$ROOT/drizzle/migrations/0011_native_age_space_guards.sql" >/dev/null
}
