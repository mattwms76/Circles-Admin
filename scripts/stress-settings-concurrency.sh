#!/usr/bin/env bash
# LOCAL ONLY: no DSNs, ambient credentials, dependency changes or TCP listeners.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NODE="$(command -v node)"
if [[ $# -ne 4 || "$1" != --engine-bin || "$3" != --output-dir || "$2" != /* || "$4" != /* ]]; then
  echo 'Usage: --engine-bin /absolute/pg/bin --output-dir /absolute/NEW-private-dir; no DSN options accepted' >&2
  exit 2
fi
if [[ "$2" == *://* || "$4" == *://* || ! -x "$2/postgres" || ! -x "$2/initdb" || ! -x "$2/pg_ctl" || -e "$4" ]]; then
  echo 'Existing local engine executables and a NEW output directory are required; DSNs are rejected' >&2
  exit 2
fi
cd "$ROOT"
exec env -i PATH=/usr/bin:/bin HOME=/tmp LANG=C.UTF-8 \
  "$NODE" "$ROOT/node_modules/tsx/dist/cli.mjs" "$ROOT/scripts/stress-settings-concurrency.ts" "$@"
