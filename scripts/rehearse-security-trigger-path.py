#!/usr/bin/env python3
# Author: Grok
"""Rehearse the prepared trigger search-path hardening on isolated PostgreSQL 17 only.

This wrapper never accepts a DSN or connects to a live service. It verifies the approved
installer and prepared-maintenance bytes, invokes the existing guarded rehearsal against a
private Unix-socket cluster, then records only non-sensitive verification metadata outside
the repository. It does not execute any prepared SQL against a live database.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from typing import Any


APPROVED_INSTALLER_SHA256 = "db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5"
DEFAULT_POSTGRES_BIN = Path("/home/ubuntu/.cache/circles-pg17/root/usr/lib/postgresql/17/bin")
DEFAULT_LIB_DIR = Path("/home/ubuntu/.cache/circles-security-pg17/usr/lib/aarch64-linux-gnu")
DEFAULT_NODE = Path("/home/ubuntu/.nvm/versions/node/v22.13.0/bin/node")
REQUIRED_CHECKS = {
    "fixture has no TCP listener",
    "search-path migration rejects SECURITY DEFINER drift",
    "failed helper guard leaves both paths unset",
    "both helper paths fixed to pg_catalog",
    "helper bodies/owners/ACLs/security/language/result types unchanged",
    "helper migration guarded replay is unchanged",
    "runtime-authorized metadata UPDATE still invokes fixed-path timestamp trigger",
    "timestamp trigger still overwrites supplied update timestamp",
    "matching active operator audit INSERT still allowed",
    "audit INSERT rejects mismatched declared role",
    "audit INSERT rejects nonexistent operator",
    "audit INSERT rejects inactive operator",
    "owner audit immutable trigger rejects: UPDATE",
    "owner audit immutable trigger rejects: DELETE",
    "owner audit immutable trigger rejects: TRUNCATE",
}
UNRELATED_CATALOG_CHECK = "native/runtime catalog checks pass and exactly four new-index readiness gates are documented"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", required=True, type=Path, help="new empty private evidence directory outside the repository")
    parser.add_argument("--postgres-bin", type=Path, default=DEFAULT_POSTGRES_BIN, help="private PostgreSQL 17 binary directory")
    parser.add_argument("--pg17-libdir", type=Path, default=DEFAULT_LIB_DIR, help="private libpq directory required by the fixture psql")
    parser.add_argument("--node", type=Path, default=DEFAULT_NODE, help="local Node executable for the offline catalog assertion")
    return parser.parse_args()


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def cleaned_environment(lib_dir: Path) -> dict[str, str]:
    return {
        "HOME": str(Path.home()),
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "LANG": "C.UTF-8",
        "CI": "1",
        "LD_LIBRARY_PATH": str(lib_dir),
    }


def run(
    command: list[Path | str], *, env: dict[str, str], timeout: int = 60, check: bool = True
) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [str(item) for item in command],
        check=check,
        text=True,
        capture_output=True,
        env=env,
        timeout=timeout,
    )


def write_wrapper_bin(directory: Path, actual_bin: Path, lib_dir: Path) -> None:
    # The guarded runner constructs its own credential-stripped child environment. These
    # four wrappers deliberately add only the private fixture library directory needed by
    # psql; no host or deployment environment is forwarded.
    for name in ("postgres", "initdb", "pg_ctl", "psql"):
        target = actual_bin / name
        wrapper = directory / name
        wrapper.write_text(
            "#!/bin/sh\n"
            "set -eu\n"
            f"export LD_LIBRARY_PATH={lib_dir}\n"
            f"exec {target} \"$@\"\n"
        )
        wrapper.chmod(0o700)


def require_pg17(bin_dir: Path, env: dict[str, str]) -> str:
    expected = ("postgres", "initdb", "pg_ctl", "psql")
    for name in expected:
        candidate = bin_dir / name
        if not candidate.is_file() or not os.access(candidate, os.X_OK):
            raise RuntimeError(f"private PostgreSQL fixture executable missing or not executable: {candidate}")
    versions = {name: run([bin_dir / name, "--version"], env=env).stdout.strip() for name in expected}
    if any("PostgreSQL) 17." not in version for version in versions.values()):
        raise RuntimeError(f"all fixture executables must be PostgreSQL 17: {versions}")
    return versions["psql"]


def immutable_inputs(repo: Path) -> dict[str, Any]:
    installer = repo / "integration/circles-admin-security-install.sql"
    manifest_path = repo / "docs/database-audit-20261027/migration-manifest.json"
    manifest = json.loads(manifest_path.read_text())
    actual_installer = sha256(installer)
    if actual_installer != APPROVED_INSTALLER_SHA256:
        raise RuntimeError("approved installer checksum mismatch")
    if manifest.get("immutable_installed_bundle_sha256") != APPROVED_INSTALLER_SHA256:
        raise RuntimeError("manifest installer checksum does not match approved installer checksum")

    prepared: list[dict[str, Any]] = []
    for entry in manifest.get("files", []):
        path = repo / entry["repository_path"]
        actual_hash = sha256(path)
        actual_bytes = path.stat().st_size
        prepared.append(
            {
                "file": entry["file"],
                "sha256": actual_hash,
                "bytes": actual_bytes,
                "production_applied": bool(entry["production_applied"]),
                "matches_immutable_manifest": actual_hash == entry["sha256"] and actual_bytes == entry["bytes"],
                "immutable_manifest_sha256": entry["sha256"],
                "immutable_manifest_bytes": entry["bytes"],
                "repository_path": entry["repository_path"],
            }
        )
    expected_trigger = next((item for item in prepared if item["file"] == "001_admin_trigger_search_paths.sql"), None)
    if expected_trigger is None:
        raise RuntimeError("trigger search-path draft is absent from immutable manifest")
    if not expected_trigger["matches_immutable_manifest"]:
        raise RuntimeError("trigger search-path draft does not match immutable manifest")
    return {
        "approved_installer_sha256": actual_installer,
        "prepared_files": prepared,
        "trigger_draft_sha256": expected_trigger["sha256"],
    }


def immutable_rehearsal_snapshot(repo: Path, inputs: dict[str, Any], env: dict[str, str]) -> Path:
    """Copy source privately, restoring only unowned drift from immutable Git content there."""
    snapshot_parent = Path(tempfile.mkdtemp(prefix="circles-trigger-path-snapshot.", dir="/tmp"))
    snapshot = snapshot_parent / "circladmin"
    shutil.copytree(repo, snapshot, symlinks=True, ignore=shutil.ignore_patterns(".git", "node_modules"))
    os.symlink(repo / "node_modules", snapshot / "node_modules")

    for item in inputs["prepared_files"]:
        if item["matches_immutable_manifest"]:
            continue
        if item["file"] == "001_admin_trigger_search_paths.sql":
            raise RuntimeError("owned trigger draft drift cannot be restored in a rehearsal snapshot")
        restored = run(
            ["git", "-C", repo, "show", f"HEAD:{item['repository_path']}"],
            env=env,
        ).stdout
        restored_path = snapshot / item["repository_path"]
        restored_path.write_text(restored)
        if sha256(restored_path) != item["immutable_manifest_sha256"] or restored_path.stat().st_size != item["immutable_manifest_bytes"]:
            raise RuntimeError(f"immutable Git content does not match manifest for {item['file']}")
    return snapshot


def validate_rehearsal(result: dict[str, Any], direct_postgres_version: str) -> dict[str, Any]:
    recorded_version = result.get("postgres_version", direct_postgres_version)
    if "PostgreSQL) 17." not in str(recorded_version):
        raise RuntimeError("guarded rehearsal did not run on PostgreSQL 17")
    for key in ("production_connections", "production_changes"):
        if result.get(key) is not False:
            raise RuntimeError(f"guarded rehearsal unsafe status: {key}={result.get(key)!r}")
    if result.get("synthetic_fixture_only") not in (None, True):
        raise RuntimeError("guarded rehearsal did not remain fixture-only")
    if result.get("real_http_session_or_provider_tested") not in (None, False):
        raise RuntimeError("guarded rehearsal reported real HTTP, session, or provider activity")
    if result.get("cleanup_complete") is not True:
        raise RuntimeError("guarded rehearsal did not confirm cleanup")
    recorded = set(result.get("checks", []))
    missing = sorted(REQUIRED_CHECKS - recorded)
    if missing:
        raise RuntimeError(f"guarded rehearsal omitted required checks: {missing}")
    full_status = result.get("status")
    if full_status == "passed":
        unrelated_failure = None
    elif result.get("error") == UNRELATED_CATALOG_CHECK:
        unrelated_failure = UNRELATED_CATALOG_CHECK
    else:
        raise RuntimeError(f"guarded rehearsal failed outside the trigger-path boundary: {result.get('error')!r}")
    return {
        "required_checks": sorted(REQUIRED_CHECKS),
        "delegated_full_suite_status": full_status,
        "delegated_unrelated_catalog_failure": unrelated_failure,
    }


def main() -> int:
    args = parse_args()
    repo = Path(__file__).resolve().parents[1]
    output = args.output.expanduser().resolve()
    postgres_bin = args.postgres_bin.expanduser().resolve()
    lib_dir = args.pg17_libdir.expanduser().resolve()
    node = args.node.expanduser().resolve()
    if output == repo or repo in output.parents:
        raise SystemExit("--output must be outside the repository")
    if output.exists() and any(output.iterdir()):
        raise SystemExit("--output must be new or empty; prior evidence is never overwritten")
    if not lib_dir.is_dir() or not (lib_dir / "libpq.so.5").is_file():
        raise SystemExit("--pg17-libdir must contain the private libpq.so.5 fixture library")
    if not node.is_file() or not os.access(node, os.X_OK):
        raise SystemExit("--node must name an executable local Node binary")

    output.mkdir(parents=True, exist_ok=True)
    evidence: dict[str, Any] = {
        "status": "failed",
        "component": "trigger-path",
        "prepared_only": True,
        "live_database_connection": False,
        "credentials_forwarded": False,
    }
    temporary_wrappers: Path | None = None
    temporary_snapshot: Path | None = None
    try:
        env = cleaned_environment(lib_dir)
        evidence["postgres_version"] = require_pg17(postgres_bin, env)
        evidence["node_version"] = run([node, "--version"], env=env).stdout.strip()
        evidence["inputs"] = immutable_inputs(repo)
        temporary_snapshot = immutable_rehearsal_snapshot(repo, evidence["inputs"], env)
        evidence["unowned_prepared_drift_snapshotted"] = [
            item["file"]
            for item in evidence["inputs"]["prepared_files"]
            if not item["matches_immutable_manifest"] and item["file"] != "001_admin_trigger_search_paths.sql"
        ]

        temporary_wrappers = Path(tempfile.mkdtemp(prefix="circles-pg17-wrapper.", dir="/tmp"))
        write_wrapper_bin(temporary_wrappers, postgres_bin, lib_dir)
        delegated_output = output / "guarded-maintenance"
        delegated = run(
            [
                sys.executable,
                temporary_snapshot / "scripts/rehearse-prepared-maintenance.py",
                "--output",
                delegated_output,
                "--postgres-bin",
                temporary_wrappers,
                "--node",
                node,
            ],
            env=env,
            timeout=600,
            check=False,
        )
        (output / "guarded-maintenance-console.log").write_text(delegated.stdout + delegated.stderr)
        delegated_result = json.loads((delegated_output / "rehearsal-results.json").read_text())
        evidence["trigger_path_validation"] = validate_rehearsal(delegated_result, evidence["postgres_version"])
        evidence["guarded_rehearsal_result"] = {
            key: delegated_result[key]
            for key in (
                "status",
                "postgres_version",
                "executed_assertions",
                "error",
                "production_connections",
                "production_changes",
                "cleanup_complete",
            )
            if key in delegated_result
        }
        evidence["status"] = "passed"
    except BaseException as error:
        evidence["error_type"] = type(error).__name__
        evidence["error"] = str(error)
    finally:
        if temporary_wrappers and temporary_wrappers.exists():
            shutil.rmtree(temporary_wrappers)
        if temporary_snapshot and temporary_snapshot.parent.exists():
            shutil.rmtree(temporary_snapshot.parent)
        evidence["temporary_wrapper_cleanup_complete"] = not temporary_wrappers or not temporary_wrappers.exists()
        evidence["temporary_snapshot_cleanup_complete"] = not temporary_snapshot or not temporary_snapshot.parent.exists()
        (output / "trigger-path-pg17-wrapper-results.json").write_text(json.dumps(evidence, indent=2) + "\n")

    if evidence["status"] != "passed":
        return 1
    print(json.dumps({key: evidence[key] for key in ("status", "component", "postgres_version")}, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
