#!/usr/bin/env bash
# Author: Grok
# Single finite PostgreSQL17 inventory; every item owns its private synthetic cluster.
# Separate from check:all/test:all because it needs PG17 binaries. Never accepts a DSN.
set -euo pipefail
cd "$(dirname "$0")/.."
BIN="${POSTGRES_BIN:-/usr/lib/postgresql/17/bin}"
# Do not inherit provider/database/loader/shell configuration in the child chain.
CLEAN=(env -i HOME="$HOME" PATH="$PATH" LANG=C.UTF-8 CI=true POSTGRES_BIN="$BIN" PGPASSFILE=/dev/null PGSERVICEFILE=/dev/null)
for program in postgres initdb pg_ctl psql; do
  [[ -x "$BIN/$program" ]] || { echo "Missing PostgreSQL17 $program at POSTGRES_BIN" >&2; exit 64; }
done
VERSION="$("${CLEAN[@]}" timeout 10s "$BIN/postgres" --version)"
[[ "$VERSION" =~ PostgreSQL\)\ 17\. ]] || { echo "PostgreSQL17 required, got: $VERSION" >&2; exit 64; }

# Explicit current-source app-bound proof (plain rehearse-admin.sh is legacy-only).
"${CLEAN[@]}" REHEARSE_APP_BOUND_NATIVE=1 REHEARSE_PHASE01=1 REHEARSE_FEATURE_READER=1 REHEARSE_ADMIN_ENHANCEMENTS=1 REHEARSE_LEGACY_REPORT_RETIREMENT=1 timeout 600s bash scripts/rehearse-admin.sh
"${CLEAN[@]}" timeout 600s bash scripts/rehearse-runtime-boundary.sh
"${CLEAN[@]}" timeout 600s bash scripts/rehearse-executor-sealing.sh
"${CLEAN[@]}" timeout 600s bash scripts/rehearse-review-handoffs.sh
"${CLEAN[@]}" timeout 600s bash scripts/rehearse-admin-audit.sh
# Python owns the deadline and cleanup, including pg_ctl failed-start/SIGTERM cases.
"${CLEAN[@]}" python3 scripts/rehearse-removal-hold.py
# Current hardened-stack recovery owns separate disposable source/target clusters.
"${CLEAN[@]}" python3 scripts/rehearse-current-backup.py
echo "All current admin database gates passed. Synthetic fixtures only, not activation proof."
