# Release-evidence skill demo and live status — 12 November 2026

## Actual result

The live status-only check found **no GitHub Actions run for exact branch head `a06a9acf4f485df9d3bb4deb75b4bb8c87037b2b`** in `mattwms76/Circles-Admin`, branch `fix/admin-security-outstanding`. The observation was made at **14:52:11 UTC**, with workflow and branch identity confirmed through **14:52:30 UTC**. A fresh pre-save check at **19:14:29 UTC** found the same source SHA, no run and no branch drift.

The active `.github/workflows/security.yml` at that SHA triggers on pull requests targeting `main`, pushes to `main`, tags matching `v*-rc.*`, and manual dispatch. An ordinary push to `fix/admin-security-outstanding` is not a configured trigger. This says nothing about uninspected PR event history. The exact-SHA run collection was complete; recent branch history was bounded to five runs and returned two.

The most recent branch run, [43226435930](https://github.com/mattwms76/Circles-Admin/actions/runs/43226435930), completed successfully at **13:25:41 UTC** for parent source **`d79b13a1ad1054426c58dc72e819776577956d4f`**, attempt 1, event `workflow_dispatch`. That older success is not CI proof for a06a9ac or this later evidence-saving commit. Its jobs, individual steps, artifact and image were not reverified in this task.

## Evidence navigation

| File                                                                    | Meaning                                                                                                                                                                          |
| ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Live status receipt](live-status-receipt.json)                         | Actual GitHub reads, exact source/workflow identity, trigger interpretation and collection limits.                                                                               |
| [Fresh pre-save status](pre-save-actions-status.json)                   | Actual read-only recheck at 19:14:29 UTC, before the new commit.                                                                                                                 |
| [Original status receipts](artifacts/original-status-receipts.zip)      | Unchanged original JSON, helper logs and exact-head workflow bytes, including the pre-save observation.                                                                          |
| [Synthetic demo results](synthetic-demo-results.json)                   | Offline examples only, not application or live acceptance evidence.                                                                                                              |
| [Original synthetic demo bundle](artifacts/synthetic-demo-evidence.zip) | Byte-preserved delivered bundle: method script, original receipts, 65-test regression log, helper identities and per-file manifest. Intentional rejection receipts are retained. |
| [Unchanged skill snapshot](artifacts/skill-snapshot.zip)                | The user-added skill's Markdown/Python files, preserved byte-for-byte without caches. Copying it to Git is not an installation claim.                                            |
| [Reproducible method](run_demo.py)                                      | Uses the skill's existing synthetic fixtures and helpers; supports an explicit skill directory and external output directory.                                                    |
| [Save gates](save-gates.json)                                           | Distinguishes observed source, inherited built/scanned image and later save; no live phase is closed.                                                                            |
| [Save check logs and review](artifacts/save-checks.zip)                 | Original local validation logs, scope-verification method/receipt and independent review. Baseline-specific method paths are historical, not live defaults.                      |
| `save-validation-receipt.json`                                          | Local save checks and application/SQL input preservation; added after validation.                                                                                                |
| `delivery-manifest.json`                                                | SHA-256 and byte count for each file in this directory except the manifest itself.                                                                                               |

Standalone JSON may be formatted for repository standards. Its parsed values remain equivalent to the unchanged originals in the archives. The delivered synthetic bundle and copied skill snapshot retain their original bytes; no historical receipt has been relabeled as current acceptance.

## Four executed synthetic examples

1. **Older green CI is not current-head CI.** The real status helper, using an in-memory fake API, reports `no_run_for_exact_latest_sha` despite an older success. It makes no GitHub requests and dispatches nothing.
2. **Same-size changed download is rejected.** An intact locally generated ZIP passes SHA-256, size and CRC checks; a one-byte change of equal file size fails SHA-256. Expectations came from local synthetic bytes, not GitHub artifact metadata. Required synthetic member presence was checked separately.
3. **Merged runtime reflects later-layer deletion.** A synthetic image retains npm bytes in its lower layer, then removes the global package and shim by whiteouts. The helper verifies their merged-filesystem absence and fixture lodash 4.18.1, linked SLSA source declarations, nested OCI descriptors and DiffIDs. No image code executes; signatures are not verified and vulnerabilities are not scanned. The fixture dependency version is not a new current-release claim.
4. **Different-image liveness cannot transfer.** A deliberately mismatched loaded-image config digest is rejected. The matching synthetic receipt is an integrity example, not an actual Docker or hosted execution result.

All **65 bundled offline regression tests passed** before the examples were run. These results do not replace Circles application tests, live provider/account tests or a fresh release scan.

## Reproduce safely outside the checkout

From the repository root, extract the byte-preserved skill snapshot and write generated fixtures outside the Git worktree:

```bash
work=$(mktemp -d)
python3 -m zipfile -e docs/release-evidence-skill-demo-20261112/artifacts/skill-snapshot.zip "$work"
python3 -m unittest discover -s "$work/circles-admin-release-evidence/scripts" -p 'test_*.py'
python3 docs/release-evidence-skill-demo-20261112/run_demo.py \
  --skill-dir "$work/circles-admin-release-evidence" \
  --output-dir "$work/demo"
```

The method uses no network, GitHub CLI, Docker, scanner, database or image execution. It generates synthetic executable-shaped file entries but never executes or extracts those image entries into the host filesystem. Generated image fixtures, duplicate OCI layouts and caches are not repository deliverables.

## Saving scope and unchanged release gates

The user explicitly authorized committing and pushing this task's work at **19:12:45 UTC**. This is a **documentation/evidence-only save to the existing private branch**, not a merge, release, tag, CI dispatch, database action, signing operation or deployment. The evidence records the older observed SHA and image identity; the resulting save commit is not rebuilt or rescanned. Its SHA and remote verification are recorded externally after push rather than creating a recursive self-SHA commit.

The inherited built/scanned source remains **d79b13a**, with linux/amd64 platform manifest **`sha256:858be64d6ba3dfffbb8d999f0d4c1f6485b2caadc7b13c51ad102211407ac04b`**. Those are inherited repository claims, not image proof newly performed in this task. See [the earlier release evidence](../release-verification-20261112/README.md).

Application, Docker, dependency/lock/workspace, workflow, certificate, prepared SQL and runtime inputs remain unchanged. Auth/authority stay recorded as installed and Home as pending; no SQL is replayed. All seven whole live phases and residual-risk/signing/release decisions remain open. No credentials, account rows, environment snapshots, scanner binaries/caches or generated executable image fixtures are included. Exact available-secret and credential-pattern hygiene checks are bounded checks, not a universal absence-of-secrets guarantee.
