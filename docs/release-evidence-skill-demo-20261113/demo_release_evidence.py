#!/usr/bin/env python3
"""Offline demonstration of circles-admin-release-evidence.

Every GitHub response, source revision, image and attestation is synthetic.
No network, Docker, image execution, scanner, credentials or repository writes.
Requires the installed skill and its bundled test fixture builders.
Run: python3 demo_release_evidence.py --skill-dir /path/to/skill --output-parent /private/work
Each execution creates a fresh private directory; existing receipts are preserved.
"""
import argparse
import contextlib
import copy
import datetime
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import zipfile


def save_json(path, data):
    with path.open("x", encoding="utf-8") as stream:
        json.dump(data, stream, indent=2)
        stream.write("\n")
    path.chmod(0o600)


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skill-dir", type=Path, required=True)
    parser.add_argument("--output-parent", type=Path, required=True)
    args = parser.parse_args()
    os.umask(0o077)
    sys.dont_write_bytecode = True
    sys.path.insert(0, str(args.skill_dir / "scripts"))
    import actions_status
    import verify_archive
    import verify_oci
    from test_actions_status import FakeAPI
    from test_verify_oci import OCI, REVISION, archive, encoded, runtime_entries

    args.output_parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    work = Path(tempfile.mkdtemp(prefix="synthetic-", dir=args.output_parent))
    results = []

    # The actual Actions collector receives only an in-memory API test double.
    stale = actions_status.collect(FakeAPI(), "example/private", "fix/security", "security.yml")
    save_json(work / "synthetic-actions-no-latest-run.json", stale)
    assert stale["latest_exact_sha_status"] == "no_run_for_exact_latest_sha"
    assert stale["latest_branch_runs"][0]["conclusion"] == "success"
    assert not stale["dispatch_performed"]
    results.append({"case": "older green run does not cover latest SHA", "expected": "not run", "actual": stale["latest_exact_sha_status"], "assertions_passed": True})

    drift = actions_status.collect(FakeAPI(drift=True), "example/private", "fix/security", "security.yml")
    save_json(work / "synthetic-actions-branch-drift.json", drift)
    assert drift["branch_changed_during_read"]
    results.append({"case": "branch changes during status read", "expected": "explicit drift", "actual": drift["branch_changed_during_read"], "assertions_passed": True})

    # Lower-layer global npm/pnpm bytes remain in the original artifact.
    # The upper layer deletes them; final-runtime checks use the merged view.
    lower = archive([
        ("usr/local/lib/node_modules/npm/package.json", "file", encoded({"name": "npm", "version": "0.0.0-synthetic"})),
        ("usr/local/bin/pnpm", "symlink", "/missing-synthetic-manager"),
    ])
    upper = archive(runtime_entries() + [
        ("usr/local/lib/node_modules/.wh.npm", "file", b""),
        ("usr/local/bin/.wh.pnpm", "file", b""),
    ])
    candidate = OCI(layers=[lower, upper], attestation=True)
    candidate.nested()
    good_dir = work / "synthetic-good-input"
    good_dir.mkdir(mode=0o700)
    good_path = candidate.save(good_dir)
    flags = ["--platform", "linux/amd64", "--expected-manifest", candidate.desc["digest"],
             "--expected-source-sha", REVISION, "--expected-lodash-version", "4.18.1"]

    def check_oci(name, path, expected_exit, extra=(), expectations=()):
        output = work / ("synthetic-" + name + "-oci-proof.json")
        with contextlib.redirect_stdout(io.StringIO()):
            code = verify_oci.main(["--oci", str(path), "--output", str(output)] + list(expectations) + list(extra))
        report = json.loads(output.read_text())
        assert code == expected_exit, report
        assert report["signatureVerified"] is False
        assert report["vulnerabilityScanning"] == "not performed"
        assert report["imageExecution"] is False
        results.append({"case": name, "expected_exit": expected_exit, "actual_exit": code, "helper_status": report["status"], "errors": report.get("errors", []), "assertions_passed": True})
        return report

    good = check_oci("merged-runtime-valid", good_path, 0, expectations=flags)
    assert good["runtimeToolingAbsence"]["unexpectedShims"] == []
    assert good["runtimeToolingAbsence"]["unexpectedGlobalPaths"] == []
    assert good["whiteouts"] and good["expectedSource"]["declarationObserved"]
    assert good["expectedSource"]["trustedBinding"] is False
    assert all(p["version"] == "4.18.1" for p in good["lodashPackages"])

    artifact = work / "synthetic-original-artifact.zip"
    with zipfile.ZipFile(artifact, "x", compression=zipfile.ZIP_DEFLATED) as z:
        z.write(good_path, "synthetic-image.tar")
        z.writestr("synthetic-source.json", json.dumps({"synthetic": True, "source_sha": REVISION}))
    expected_hash, expected_size = sha256(artifact), artifact.stat().st_size

    def check_archive(name, path, expected_exit):
        output = work / ("synthetic-" + name + "-archive-proof.json")
        with contextlib.redirect_stdout(io.StringIO()):
            code = verify_archive.main(["--archive", str(path), "--expected-sha256", expected_hash,
                                       "--expected-size", str(expected_size), "--output", str(output)])
        report = json.loads(output.read_text())
        assert code == expected_exit, report
        if expected_exit == 0:
            assert {m["name"] for m in report["members"]} == {"synthetic-image.tar", "synthetic-source.json"}
        results.append({"case": name, "expected_exit": expected_exit, "actual_exit": code,
                        "archive_verified": report["verified"], "error_category": report.get("error_category"), "assertions_passed": True})
        return report

    check_archive("original-archive", artifact, 0)
    changed = work / "synthetic-tampered-artifact.zip"
    changed_bytes = bytearray(artifact.read_bytes())
    changed_bytes[len(changed_bytes) // 2] ^= 1
    changed.write_bytes(changed_bytes)
    bad_archive = check_archive("tampered-archive", changed, 2)
    assert bad_archive["error_category"] == "archive_identity_mismatch"
    assert bad_archive["extraction_performed"] is False

    corrupt = copy.deepcopy(candidate)
    corrupt.blobs[corrupt.config_desc["digest"]] += b" "
    corrupt_dir = work / "synthetic-corrupt-input"
    corrupt_dir.mkdir(mode=0o700)
    bad_oci = check_oci("tampered-oci-blob", corrupt.save(corrupt_dir), 1)
    assert "Blob hash mismatch" in " ".join(bad_oci["errors"])

    shim = OCI(entries=runtime_entries() + [("usr/local/bin/pnpm", "symlink", "/missing")])
    shim_dir = work / "synthetic-shim-input"
    shim_dir.mkdir(mode=0o700)
    bad_shim = check_oci("dangling-manager-shim", shim.save(shim_dir), 1)
    assert "PATH shims" in " ".join(bad_shim["errors"])

    loaded = work / "synthetic-loaded-image-mismatch.json"
    save_json(loaded, {"synthetic": True, "imageId": "sha256:" + "0" * 64})
    bad_bridge = check_oci("separate-image-runtime", good_path, 1, extra=["--loaded-image-json", str(loaded)], expectations=flags)
    assert "Loaded imageId/config digest mismatch" in " ".join(bad_bridge["errors"])

    # The safe writer must not overwrite even a previously successful receipt.
    prior = work / "synthetic-merged-runtime-valid-oci-proof.json"
    prior_hash = sha256(prior)
    refusal_exit = None
    with contextlib.redirect_stderr(io.StringIO()), contextlib.redirect_stdout(io.StringIO()):
        try:
            verify_oci.main(["--oci", str(good_path), "--output", str(prior)])
        except SystemExit as exc:
            refusal_exit = exc.code
    assert refusal_exit == 2 and sha256(prior) == prior_hash
    save_json(work / "synthetic-existing-receipt-preservation.json", {
        "synthetic": True, "refusal_exit": refusal_exit,
        "receipt_sha256_before": prior_hash, "receipt_sha256_after": sha256(prior),
        "original_receipt_preserved": True,
    })
    results.append({"case": "existing receipt overwrite", "expected": "refused, original unchanged", "actual_exit": refusal_exit, "original_preserved": True, "assertions_passed": True})

    gates = {
        "synthetic_demo_only": True,
        "live_release_verdict": "not assessed",
        "local_components": {
            "synthetic_archive_integrity": "verified",
            "synthetic_oci_integrity_and_selected_static_expectations": "verified",
            "vulnerability_scan": None,
            "signature_trust": None,
            "actual_executed_image": None,
            "real_repository_latest_sha_status": None,
        },
        "phases": [
            {"number": 1, "name": "Credential containment", "status": "open", "missing": "owner-authorized containment and consumer/session proof"},
            {"number": 2, "name": "Target/access", "status": "open", "missing": "existing authorized target and operator/release/rollback owners"},
            {"number": 3, "name": "Database/Auth", "status": "open", "missing": "approved real schema/auth/runtime evidence"},
            {"number": 4, "name": "Immutable release", "status": "open", "missing": "real exact-source CI/artifact, attributable scan, signing and owner decisions"},
            {"number": 5, "name": "Staging", "status": "open", "missing": "approved deployment and restricted-runtime TLS/readiness evidence"},
            {"number": 6, "name": "Real acceptance", "status": "open", "missing": "nominated real accounts/operators/devices and scoped acceptance outcomes"},
            {"number": 7, "name": "Production/closeout", "status": "open", "missing": "explicit publication authorization, acceptance and observation/rollback plan"},
        ],
        "external_actions": {"network_access": False, "workflow_dispatched": False, "git_commit_or_push": False,
                             "database_query_or_mutation": False, "deployment": False, "image_execution": False,
                             "scan_performed": False, "risk_accepted": False},
    }
    save_json(work / "synthetic-seven-phase-gates.json", gates)
    summary = {
        "synthetic_demo_only": True,
        "observed_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "method": "Run the installed skill helpers against bundled in-memory test fixtures; no live service calls.",
        "source_revision_is_fixture_not_real_commit": REVISION,
        "image_is_synthetic_and_never_executed": True,
        "certificate_is_synthetic_not_a_trusted_CA": True,
        "declared_node_and_dependency_versions_are_fixture_values_not_live_project_claims": True,
        "actual_scanning_and_signing_not_performed": True,
        "all_expected_outcomes_confirmed": all(item["assertions_passed"] for item in results),
        "results": results,
        "synthetic_good_image": {"manifest_digest": good["platformManifestDigest"], "config_digest": good["configDigest"],
                                 "whiteouts": good["whiteouts"], "lodash_packages": good["lodashPackages"],
                                 "source_declaration_observed": good["expectedSource"]["declarationObserved"],
                                 "source_trusted_binding": good["expectedSource"]["trustedBinding"]},
        "scope": gates["external_actions"],
    }
    save_json(work / "demo-summary.json", summary)
    print(json.dumps({"output_directory": str(work), "all_expected_outcomes_confirmed": True, "results": results}, indent=2))


if __name__ == "__main__":
    main()
