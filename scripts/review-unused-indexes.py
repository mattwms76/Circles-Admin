#!/usr/bin/env python3
# Author: Grok
"""Fail-closed offline triage for saved PostgreSQL index metadata.

This program accepts only a bounded JSON export already saved to disk.  It has
no database driver, network client, subprocess invocation, or DDL generator.
A zero scan count can reach only the ``needs_review`` state; it can never
produce an executable change.
"""

from __future__ import annotations

import argparse
from datetime import datetime
import json
from pathlib import Path
import sys
from typing import Any

MAX_INPUT_BYTES = 4 * 1024 * 1024
MAX_ROWS_PER_COLLECTION = 1000
REQUIRED_COLLECTIONS = (
    "indexes",
    "foreign_keys",
    "constraint_dependencies",
    "stats",
)

READ_ONLY_QUERY_TEMPLATE = """-- PostgreSQL catalog capture template for offline review only.
-- This template is not executed by review-unused-indexes.py. Run it only through
-- a separately approved read-only process, save normalized metadata locally, and
-- mark capture.complete=true only after each collection is known complete.
-- Each statement is bounded with LIMIT 1000; a capped result is incomplete unless
-- a separately approved capture process paginates it and records that completion.

-- Index inventory. Normalize key_attnums_text into an integer JSON array.
SELECT
  i.indexrelid::text AS index_oid,
  table_ns.nspname AS schema_name,
  table_rel.relname AS table_name,
  index_rel.relname AS index_name,
  i.indkey::text AS key_attnums_text,
  i.indisprimary AS is_primary,
  i.indisunique AS is_unique,
  i.indisvalid AS is_valid,
  i.indisready AS is_ready,
  i.indisreplident AS is_replica_identity,
  i.indislive AS is_live
FROM pg_index AS i
JOIN pg_class AS index_rel ON index_rel.oid = i.indexrelid
JOIN pg_class AS table_rel ON table_rel.oid = i.indrelid
JOIN pg_namespace AS table_ns ON table_ns.oid = table_rel.relnamespace
ORDER BY table_ns.nspname, table_rel.relname, index_rel.relname
LIMIT 1000;

-- Child-side foreign-key keys. An index beginning with conkey is protected.
SELECT
  con.oid::text AS constraint_oid,
  ns.nspname AS schema_name,
  rel.relname AS table_name,
  con.conname AS constraint_name,
  con.conkey::text AS key_attnums_text
FROM pg_constraint AS con
JOIN pg_class AS rel ON rel.oid = con.conrelid
JOIN pg_namespace AS ns ON ns.oid = rel.relnamespace
WHERE con.contype = 'f'
ORDER BY ns.nspname, rel.relname, con.conname
LIMIT 1000;

-- Constraint-owned indexes, including primary, unique, and exclusion constraints.
SELECT
  con.oid::text AS constraint_oid,
  con.conname AS constraint_name,
  con.conindid::text AS index_oid
FROM pg_constraint AS con
WHERE con.conindid <> 0
ORDER BY con.oid
LIMIT 1000;

-- Usage counters paired with the database statistics reset timestamp.
SELECT
  stats.indexrelid::text AS index_oid,
  stats.idx_scan,
  db.stats_reset AS stats_reset_at
FROM pg_stat_all_indexes AS stats
CROSS JOIN LATERAL (
  SELECT stats_reset
  FROM pg_stat_database
  WHERE datname = current_database()
  LIMIT 1
) AS db
ORDER BY stats.indexrelid
LIMIT 1000;
"""


class ReviewInputError(ValueError):
    """Raised for an invalid or unbounded saved metadata capture."""


def _nonempty_string(value: Any) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _parse_timestamp(value: Any) -> datetime | None:
    if not _nonempty_string(value):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else None


def _integer_array(value: Any) -> list[int] | None:
    if not isinstance(value, list) or not value:
        return None
    if any(isinstance(item, bool) or not isinstance(item, int) for item in value):
        return None
    return value


def _read_json(path: Path) -> dict[str, Any]:
    try:
        if path.stat().st_size > MAX_INPUT_BYTES:
            raise ReviewInputError("saved catalog exceeds the 4 MiB bound")
        with path.open("r", encoding="utf-8") as source:
            data = json.load(source)
    except OSError as error:
        raise ReviewInputError("saved catalog could not be read") from error
    except json.JSONDecodeError as error:
        raise ReviewInputError("saved catalog is not valid JSON") from error
    if not isinstance(data, dict):
        raise ReviewInputError("saved catalog root must be an object")
    return data


def _collection(data: dict[str, Any], name: str) -> list[dict[str, Any]]:
    value = data.get(name)
    if not isinstance(value, list):
        raise ReviewInputError(f"{name} must be an array")
    if len(value) > MAX_ROWS_PER_COLLECTION:
        raise ReviewInputError(f"{name} exceeds the {MAX_ROWS_PER_COLLECTION}-row bound")
    if any(not isinstance(item, dict) for item in value):
        raise ReviewInputError(f"{name} entries must be objects")
    return value


def _context_gates(data: dict[str, Any]) -> list[str]:
    gates: list[str] = []
    capture = data.get("capture")
    if not isinstance(capture, dict) or capture.get("complete") is not True:
        gates.append("capture_not_marked_complete")

    context = data.get("review_context")
    if not isinstance(context, dict):
        return gates + [
            "baseline_missing_or_invalid",
            "statistics_reset_missing_or_invalid",
            "observation_window_missing_or_invalid",
            "representative_workload_missing_or_invalid",
            "reviewer_decision_missing_or_invalid",
            "rollback_missing_or_invalid",
        ]

    baseline = context.get("baseline")
    reset = context.get("statistics_reset")
    window = context.get("observation_window")
    workload = context.get("workload")
    reviewer = context.get("reviewer")
    rollback = context.get("rollback")

    baseline_at = (
        _parse_timestamp(baseline.get("captured_at")) if isinstance(baseline, dict) else None
    )
    reset_at = (
        _parse_timestamp(reset.get("observed_at")) if isinstance(reset, dict) else None
    )
    starts_at = _parse_timestamp(window.get("started_at")) if isinstance(window, dict) else None
    ends_at = _parse_timestamp(window.get("ended_at")) if isinstance(window, dict) else None

    if not isinstance(baseline, dict) or not (
        _nonempty_string(baseline.get("reference")) and baseline_at
    ):
        gates.append("baseline_missing_or_invalid")
    if not isinstance(reset, dict) or not (
        _nonempty_string(reset.get("reference")) and reset_at
    ):
        gates.append("statistics_reset_missing_or_invalid")
    if not isinstance(window, dict) or not (
        _nonempty_string(window.get("reference"))
        and window.get("representative") is True
        and starts_at
        and ends_at
    ):
        gates.append("observation_window_missing_or_invalid")
    elif starts_at >= ends_at:
        gates.append("observation_window_missing_or_invalid")
    if baseline_at and reset_at and starts_at and not (
        reset_at <= baseline_at <= starts_at
    ):
        gates.append("baseline_reset_window_order_invalid")
    if not isinstance(workload, dict) or not (
        workload.get("representative") is True
        and _nonempty_string(workload.get("reference"))
    ):
        gates.append("representative_workload_missing_or_invalid")
    if not isinstance(reviewer, dict) or reviewer.get("decision") not in {"keep", "review"} or not _nonempty_string(
        reviewer.get("reference")
    ):
        gates.append("reviewer_decision_missing_or_invalid")
    if not isinstance(rollback, dict) or not (
        rollback.get("known") is True and _nonempty_string(rollback.get("reference"))
    ):
        gates.append("rollback_missing_or_invalid")
    return sorted(set(gates))


def _canonical_index_id(index: dict[str, Any]) -> str | None:
    value = index.get("index_oid")
    if isinstance(value, bool) or not isinstance(value, (str, int)):
        return None
    result = str(value).strip()
    return result or None


def _same_relation(index: dict[str, Any], foreign_key: dict[str, Any]) -> bool:
    return (
        _nonempty_string(index.get("schema_name"))
        and _nonempty_string(index.get("table_name"))
        and index.get("schema_name") == foreign_key.get("schema_name")
        and index.get("table_name") == foreign_key.get("table_name")
    )


def _foreign_key_leading_dependency(
    index: dict[str, Any], foreign_keys: list[dict[str, Any]]
) -> bool:
    key_attnums = _integer_array(index.get("key_attnums"))
    if key_attnums is None:
        return False
    for foreign_key in foreign_keys:
        foreign_key_attnums = _integer_array(foreign_key.get("key_attnums"))
        if (
            foreign_key_attnums is not None
            and _same_relation(index, foreign_key)
            and key_attnums[: len(foreign_key_attnums)] == foreign_key_attnums
        ):
            return True
    return False


def _protection_reasons(
    index: dict[str, Any],
    constraint_index_ids: set[str],
    foreign_keys: list[dict[str, Any]],
) -> list[str]:
    reasons: list[str] = []
    index_id = _canonical_index_id(index)
    if index.get("is_primary") is True:
        reasons.append("primary_index")
    if index.get("is_unique") is True:
        reasons.append("unique_index")
    if index.get("is_replica_identity") is True:
        reasons.append("replica_identity_index")
    if index.get("is_valid") is not True:
        reasons.append("invalid_or_unknown_validity")
    if index.get("is_ready") is not True:
        reasons.append("not_ready_or_unknown_readiness")
    if index.get("is_live") is not True:
        reasons.append("not_live_or_unknown_liveness")
    if index_id is not None and index_id in constraint_index_ids:
        reasons.append("constraint_dependency")
    if _foreign_key_leading_dependency(index, foreign_keys):
        reasons.append("foreign_key_leading_columns")
    if _integer_array(index.get("key_attnums")) is None:
        reasons.append("unknown_or_empty_key_columns")
    return reasons


def _stats_by_index(stats: list[dict[str, Any]]) -> tuple[dict[str, int], set[str]]:
    values: dict[str, int] = {}
    duplicates: set[str] = set()
    for stat in stats:
        value = stat.get("index_oid")
        if isinstance(value, bool) or not isinstance(value, (str, int)):
            continue
        index_id = str(value).strip()
        scans = stat.get("idx_scan")
        if not index_id or isinstance(scans, bool) or not isinstance(scans, int) or scans < 0:
            continue
        if index_id in values:
            duplicates.add(index_id)
        else:
            values[index_id] = scans
    return values, duplicates


def _index_label(index: dict[str, Any], ordinal: int) -> dict[str, str]:
    """Return a stable, metadata-only identifier without assuming valid input names."""
    return {
        "index_oid": _canonical_index_id(index) or f"unknown-{ordinal}",
        "schema_name": index.get("schema_name") if _nonempty_string(index.get("schema_name")) else "<unknown>",
        "table_name": index.get("table_name") if _nonempty_string(index.get("table_name")) else "<unknown>",
        "index_name": index.get("index_name") if _nonempty_string(index.get("index_name")) else "<unknown>",
    }


def build_review(data: dict[str, Any]) -> dict[str, Any]:
    """Build deterministic keep/needs_review output from saved metadata only."""
    indexes = _collection(data, "indexes")
    foreign_keys = _collection(data, "foreign_keys")
    dependencies = _collection(data, "constraint_dependencies")
    stats = _collection(data, "stats")

    gate_failures = _context_gates(data)
    constraint_index_ids = {
        str(dependency["index_oid"]).strip()
        for dependency in dependencies
        if not isinstance(dependency.get("index_oid"), bool)
        and isinstance(dependency.get("index_oid"), (str, int))
        and str(dependency["index_oid"]).strip()
    }
    scans_by_index, duplicate_stat_ids = _stats_by_index(stats)
    reviewer = data.get("review_context", {}).get("reviewer", {})
    reviewer_decision = reviewer.get("decision") if isinstance(reviewer, dict) else None

    decisions: list[dict[str, Any]] = []
    for ordinal, index in enumerate(indexes, start=1):
        label = _index_label(index, ordinal)
        reasons = _protection_reasons(index, constraint_index_ids, foreign_keys)
        index_id = label["index_oid"]
        if reasons:
            decision = "keep"
        elif gate_failures:
            decision = "keep"
            reasons = [f"gate:{gate}" for gate in gate_failures]
        elif index_id in duplicate_stat_ids:
            decision = "keep"
            reasons = ["duplicate_statistics_rows"]
        elif index_id not in scans_by_index:
            decision = "keep"
            reasons = ["statistics_missing_or_invalid"]
        elif scans_by_index[index_id] != 0:
            decision = "keep"
            reasons = ["nonzero_idx_scan"]
        elif reviewer_decision == "keep":
            decision = "keep"
            reasons = ["reviewer_decision_keep"]
        else:
            # The only permissive branch remains a manual-review state, never an action.
            decision = "needs_review"
            reasons = ["zero_idx_scan_after_complete_review_gates"]
        decisions.append({**label, "decision": decision, "reasons": reasons})

    decisions.sort(
        key=lambda item: (
            item["schema_name"],
            item["table_name"],
            item["index_name"],
            item["index_oid"],
        )
    )
    return {
        "schema_version": 1,
        "mode": "offline_metadata_only",
        "database_execution": False,
        "ddl_emitted": False,
        "automatic_removals": 0,
        "global_gate_failures": gate_failures,
        "summary": {
            "keep": sum(item["decision"] == "keep" for item in decisions),
            "needs_review": sum(item["decision"] == "needs_review" for item in decisions),
        },
        "decisions": decisions,
    }


def _write_json(path: Path, value: dict[str, Any]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(value, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    except OSError as error:
        raise ReviewInputError("review output could not be written") from error


def _write_template(path: Path) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(READ_ONLY_QUERY_TEMPLATE, encoding="utf-8")
    except OSError as error:
        raise ReviewInputError("query template could not be written") from error


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Review bounded saved index metadata without contacting PostgreSQL."
    )
    parser.add_argument("--input", type=Path, help="Saved normalized JSON catalog")
    parser.add_argument("--output", type=Path, help="JSON review output path")
    parser.add_argument(
        "--emit-read-only-query-template",
        type=Path,
        help="Write a static bounded SELECT-only catalog template; never execute it",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv if argv is not None else sys.argv[1:])
    try:
        if args.emit_read_only_query_template:
            _write_template(args.emit_read_only_query_template)
        if bool(args.input) != bool(args.output):
            raise ReviewInputError("--input and --output must be supplied together")
        if args.input and args.output:
            _write_json(args.output, build_review(_read_json(args.input)))
        elif not args.emit_read_only_query_template:
            raise ReviewInputError("supply --input/--output and/or --emit-read-only-query-template")
    except ReviewInputError as error:
        print(f"review-unused-indexes: {error}", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
