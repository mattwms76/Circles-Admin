#!/usr/bin/env bash
# Starts/stops a DISPOSABLE local PostgreSQL 17 fixture for the database-backed
# Vitest suites (tests/integration). Never connects to a real database: the
# cluster is created in /tmp with no TCP listener, and the environment is
# scrubbed of database/credential variables first.
#
#   scripts/fixture-postgres.sh up     -> prints the socket directory on stdout
#   scripts/fixture-postgres.sh down DIR
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# shellcheck source=lib/fixture-postgres.sh
source "$ROOT/scripts/lib/fixture-postgres.sh"
fixture_scrub_env
fixture_resolve_bin
case "${1:-}" in
  up)
    fixture_require_pg17 >&2
    fixture_start_cluster >&2 || { fixture_stop_cluster; exit 1; }
    if ! { fixture_load_base_schema && fixture_load_app_bound; } >&2; then
      fixture_stop_cluster
      exit 1
    fi
    echo "$CLUSTER"
    ;;
  down)
    DIR="${2:-}"
    [[ "$DIR" == /tmp/circles-admin-rehearsal.* ]] || { echo "Refusing to stop anything but a disposable /tmp rehearsal cluster" >&2; exit 64; }
    CLUSTER="$DIR"
    fixture_stop_cluster
    ;;
  *)
    echo "usage: $0 up | down DIR" >&2
    exit 64
    ;;
esac
