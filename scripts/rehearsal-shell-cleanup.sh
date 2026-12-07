#!/usr/bin/env bash
# Author: Grok
# Shared only by disposable, local shell DB rehearsals. Never accepts an existing
# cluster: callers register their own mktemp directory before running initdb.

rehearsal_register_cluster() {
  REHEARSAL_CLEANUP_UNCERTAIN=0
  REHEARSAL_START_ATTEMPTED=0
  if [[ ! "$CLUSTER" =~ ^/tmp/circles-admin-(rehearsal|runtime-boundary|executor-sealing)\.[[:alnum:]]{6}$ ]] ||
     [[ ! -d "$CLUSTER" || -L "$CLUSTER" || ! -O "$CLUSTER" ]]; then
    echo "Refusing to register an unowned rehearsal cluster" >&2
    return 1
  fi
  printf '%s\n' "$$" > "$CLUSTER/.shell-rehearsal-owned"
}

rehearsal_cleanup_cluster() {
  [[ -n "${CLUSTER:-}" ]] || return 0
  # Do not retry/delete on EXIT after an earlier between-cluster cleanup failed.
  if [[ "${REHEARSAL_CLEANUP_UNCERTAIN:-0}" == "1" ]]; then
    echo "CLEANUP uncertain; retained cluster and logs: $CLUSTER" >&2
    return 1
  fi
  if [[ ! "$CLUSTER" =~ ^/tmp/circles-admin-(rehearsal|runtime-boundary|executor-sealing)\.[[:alnum:]]{6}$ ]] ||
     [[ ! -d "$CLUSTER" || -L "$CLUSTER" || ! -O "$CLUSTER" || -L "$CLUSTER/data" ||
        ! -f "$CLUSTER/.shell-rehearsal-owned" || -L "$CLUSTER/.shell-rehearsal-owned" ]] ||
     [[ "$(< "$CLUSTER/.shell-rehearsal-owned")" != "$$" ]]; then
    REHEARSAL_CLEANUP_UNCERTAIN=1
    echo "CLEANUP ownership uncertain; retained directory: $CLUSTER" >&2
    return 1
  fi

  local log="$CLUSTER/cleanup.log" stop_status=0 server_status=0 proof="status=3"
  if ! printf 'CLEANUP attempting bounded stop and status\n' >> "$log"; then
    REHEARSAL_CLEANUP_UNCERTAIN=1
    echo "CLEANUP cannot retain evidence; retained cluster: $CLUSTER" >&2
    return 1
  fi
  # Attempt stop even after a failed start: pg_ctl may have launched a server.
  # kill-after bounds tools which ignore TERM; pg_ctl's own wait is bounded too.
  if timeout --kill-after=5s 15s "$BIN/pg_ctl" -D "$CLUSTER/data" -w -t 10 -m immediate stop >> "$log" 2>&1; then
    stop_status=0
  else
    stop_status=$?
  fi
  if timeout --kill-after=5s 10s "$BIN/pg_ctl" -D "$CLUSTER/data" status >> "$log" 2>&1; then
    server_status=0
  else
    server_status=$?
  fi
  if ! printf 'stop_exit=%s status_exit=%s\n' "$stop_status" "$server_status" >> "$log"; then
    REHEARSAL_CLEANUP_UNCERTAIN=1
    echo "CLEANUP evidence write failed; retained cluster: $CLUSTER" >&2
    return 1
  fi
  # Status 3 explicitly proves no running server. Status 4 normally means an
  # inaccessible directory, NOT shutdown. Its sole safe exception is our owned
  # never-created data directory when this process never attempted startup.
  if [[ "$server_status" == "4" && "${REHEARSAL_START_ATTEMPTED:-1}" == "0" &&
        ! -e "$CLUSTER/data" && ! -L "$CLUSTER/data" ]]; then
    proof="status=4, owned absent data, startup never attempted"
  elif [[ "$server_status" != "3" ]]; then
    REHEARSAL_CLEANUP_UNCERTAIN=1
    echo "CLEANUP uncertain (stop=$stop_status status=$server_status); retained cluster and logs: $CLUSTER" >&2
    return 1
  fi
  # A failed stop permits removal only after the independent proof above.
  # Timeout, command-not-found and arbitrary nonzero status never permit it.
  local stopped_cluster="$CLUSTER"
  if rm -rf -- "$stopped_cluster" && [[ ! -e "$stopped_cluster" && ! -L "$stopped_cluster" ]]; then
    CLUSTER=""
    echo "CLEANUP proven safe (stop=$stop_status $proof), removed: $stopped_cluster" >&2
    return 0
  fi
  REHEARSAL_CLEANUP_UNCERTAIN=1
  echo "CLEANUP removal failed after proven stop: $stopped_cluster" >&2
  return 1
}

rehearsal_cleanup_exit() {
  local original_status="$1" cleanup_status=0
  trap - EXIT
  # A second signal must not interrupt the bounded cleanup or recurse into it.
  trap '' INT TERM
  if "$REHEARSAL_CLEANUP_CALLBACK"; then
    cleanup_status=0
  else
    cleanup_status=$?
  fi
  if [[ "$original_status" == "0" && "$cleanup_status" != "0" ]]; then
    original_status="$cleanup_status"
  fi
  exit "$original_status"
}

rehearsal_install_cleanup_traps() {
  REHEARSAL_CLEANUP_CALLBACK="$1"
  trap 'rehearsal_cleanup_exit "$?"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
}
