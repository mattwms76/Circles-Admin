#!/usr/bin/env bash
set -euo pipefail
# NEVER connect to deployment databases: create a new local cluster with no TCP listener.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# This runs in its own subprocess and does not change the live server environment.
while IFS= read -r KEY; do
  if [[ "$KEY" =~ DATABASE|SUPABASE|JWT|OPENAI|API_KEY|OAUTH|SECRET|TOKEN|STRIPE|AWS ]]; then
    unset "$KEY"
  fi
done < <(compgen -e)
export VITE_APP_ID="circles-admin-rehearsal"
export MANUS_PROJECT_ID="circles-admin-rehearsal"
BIN="${POSTGRES_BIN:-/usr/lib/postgresql/16/bin}"
CLUSTER="$(mktemp -d /tmp/circles-admin-rehearsal.XXXXXX)"
cleanup() {
  "$BIN/pg_ctl" -D "$CLUSTER/data" -m immediate stop >/dev/null 2>&1 || true
  rm -rf "$CLUSTER"
}
trap cleanup EXIT
"$BIN/initdb" -D "$CLUSTER/data" -U fixture_superuser --auth=trust --no-locale --encoding=UTF8 >/dev/null
"$BIN/pg_ctl" -D "$CLUSTER/data" -l "$CLUSTER/server.log" -o "-k $CLUSTER -p 55439 -c listen_addresses=" start >/dev/null
"$BIN/psql" -X -h "$CLUSTER" -p 55439 -U fixture_superuser -d postgres -v ON_ERROR_STOP=1 -q \
  -c 'CREATE ROLE postgres LOGIN NOSUPERUSER CREATEROLE BYPASSRLS INHERIT; ALTER DATABASE postgres OWNER TO postgres; GRANT pg_read_all_stats TO postgres;'
LISTEN_ADDRESS="$("$BIN/psql" -X -h "$CLUSTER" -p 55439 -U fixture_superuser -d postgres -t -A -c 'SHOW listen_addresses')"
[[ -z "$LISTEN_ADDRESS" ]] || { echo "Fixture must not have a TCP listener" >&2; exit 1; }
PSQL=("$BIN/psql" -X -h "$CLUSTER" -p 55439 -U postgres -d postgres -v ON_ERROR_STOP=1)
"${PSQL[@]}" -q -c 'CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;'
"${PSQL[@]}" -q -f "$ROOT/fixtures/circles-current-schema.sql" >/dev/null
"${PSQL[@]}" -q -f "$ROOT/fixtures/supabase-auth.sql" >/dev/null
# Owner matches verified Supabase postgres: not SUPERUSER, but CREATEROLE/BYPASSRLS.
cd "$ROOT"
if [[ "${REHEARSE_LEGACY_REPORT_RETIREMENT:-0}" == "1" ]]; then
  # Harmless owner-owned fixture, never production; verify exact helper cleanup.
  "${PSQL[@]}" -q -c 'CREATE SCHEMA circles_admin; CREATE FUNCTION circles_admin.native_report_review_allowed(uuid,text,text,integer) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,circles_admin,circles_app AS $$ SELECT false $$;'
  echo 'Synthetic obsolete report helper seeded before atomic installation.'
fi
if [[ "${REHEARSE_SECURITY_BUNDLE:-0}" == "1" ]]; then
  "${PSQL[@]}" -q -f "$ROOT/integration/circles-admin-security-install.sql" >/dev/null
else
  "${PSQL[@]}" -q -f "$ROOT/integration/circles-admin-runtime-preflight.sql" >/dev/null
  "${PSQL[@]}" -q -f "$ROOT/drizzle/migrations/0001_circles_admin_schema.sql" >/dev/null
  "${PSQL[@]}" -q -f "$ROOT/integration/circles-admin-grants.sql" >/dev/null
  "${PSQL[@]}" -q -f "$ROOT/integration/circles-admin-parity-grants.sql" >/dev/null
  "${PSQL[@]}" -q -f "$ROOT/drizzle/migrations/0002_supabase_admin_security.sql" >/dev/null
  "${PSQL[@]}" -q -f "$ROOT/drizzle/migrations/0003_native_executor_sealing.sql" >/dev/null
  "${PSQL[@]}" -q -f "$ROOT/drizzle/migrations/0005_admin_runtime_boundary.sql" >/dev/null
  "${PSQL[@]}" -q -f "$ROOT/drizzle/migrations/0006_admin_scoped_read_authority.sql" >/dev/null
fi
REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-admin.ts
REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-parity.ts
REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-supabase.ts
if [[ "${REHEARSE_PHASE01:-0}" == "1" ]]; then
  REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-scoped-reads.ts
  REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-audit-asof.ts
  REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-session-app-boundary.ts
fi
if [[ "${REHEARSE_FEATURE_READER:-0}" == "1" ]]; then
  "${PSQL[@]}" -q -f "$ROOT/integration/circles-mobile-feature-reader.sql" >/dev/null
  REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-feature-reader.ts
fi
if [[ "${REHEARSE_ADMIN_ENHANCEMENTS:-0}" == "1" ]]; then
  "${PSQL[@]}" -q -f "$ROOT/drizzle/migrations/0004_admin_review_handoffs.sql" >/dev/null
  REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-review-handoffs.ts
  REHEARSAL_SOCKET="$CLUSTER" pnpm exec tsx scripts/rehearse-admin-enhancements.ts
fi
