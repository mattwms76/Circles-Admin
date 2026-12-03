#!/usr/bin/env bash
# Runs every admin database rehearsal in one place. Each rehearsal builds its own disposable
# PostgreSQL 17 cluster on a private socket, applies the real migration chain, and removes the
# cluster on exit. None of them touch a deployed database.
#
# This is the single database gate. It is separate from `pnpm check:all` because it needs a local
# PostgreSQL 17 install (POSTGRES_BIN, default /usr/lib/postgresql/17/bin).
set -euo pipefail
cd "$(dirname "$0")/.."

bash scripts/rehearse-review-handoffs.sh
bash scripts/rehearse-admin-audit.sh
echo "All admin database rehearsals passed."
