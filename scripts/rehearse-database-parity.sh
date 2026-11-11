#!/usr/bin/env bash
# LOCAL FIXTURES ONLY: no deployment DSN, credential forwarding or dependency installation.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if ! NODE="$(command -v node)"; then
  echo 'Node.js must be on PATH before this wrapper clears credentials; use an existing absolute Node executable to invoke the TypeScript runner directly if needed.' >&2
  exit 64
fi
if [[ ( $# -ne 4 && $# -ne 6 ) || "$1" != --engine-bin || "$3" != --output-dir || "$2" != /* || "$4" != /* ]]; then
  echo 'Usage: bash scripts/rehearse-database-parity.sh --engine-bin /absolute/pg17/bin --output-dir /absolute/NEW-private-dir [--artifacts-dir /absolute/private-repair-artifacts]' >&2
  exit 64
fi
if [[ $# -eq 6 && ( "$5" != --artifacts-dir || "$6" != /* || "$6" == *://* ) ]]; then
  echo 'Only an absolute private artifact directory is accepted; no DSN options.' >&2
  exit 64
fi
for tool in postgres initdb pg_ctl psql; do
  [[ -x "$2/$tool" ]] || { echo "Existing PG17 $tool required; no engine download or waiting occurs" >&2; exit 64; }
done
[[ ! -e "$4" ]] || { echo 'Evidence output must be NEW' >&2; exit 64; }
cd "$ROOT"
exec env -i PATH=/usr/bin:/bin HOME=/tmp LANG=C.UTF-8 \
  "$NODE" "$ROOT/node_modules/tsx/dist/cli.mjs" "$ROOT/scripts/rehearse-database-parity.ts" "$@"
