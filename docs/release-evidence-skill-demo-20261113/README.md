# Release-evidence skill demo and evidence-only save — 13 November 2026

## Actual result

The user-added `circles-admin-release-evidence` skill passed **178 offline regression tests**. Its real helper functions were then exercised against synthetic Actions responses, locally constructed archives and OCI fixtures. All nine expected outcomes were confirmed: two status scenarios, a valid merged-runtime inspection, valid archive recovery, three deliberate artifact/runtime failures, a mismatched loaded-image identity and refusal to overwrite an existing receipt.

These are **local helper demonstrations**, not actual application CI, vulnerability scanning, trusted signing, image execution, database acceptance or deployment evidence. Expected artifact hashes and source revisions were generated from synthetic local inputs, not GitHub artifact metadata. The fixture's Node/lodash declarations and synthetic certificate are not claims about a live release. All seven whole live-release phases remain open.

## Evidence navigation

| File                                                                 | Purpose                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Demo summary](demo-summary.json)                                    | Original demo outcomes and explicitly synthetic image identities.                                                                                                                                                                                                      |
| [Synthetic seven-phase gates](synthetic-seven-phase-gates.json)      | Untested live components remain unknown and all seven whole phases remain open.                                                                                                                                                                                        |
| [Original demo evidence](artifacts/original-demo-evidence.zip)       | Byte-preserved delivered pack: actual helper receipts, demo script, complete 178-test log and per-file manifest. Intentional failures remain included.                                                                                                                 |
| [Original synthetic inputs](artifacts/original-synthetic-inputs.zip) | Full original locally constructed artifact ZIP, same-size tampered ZIP and original malformed/dangling-shim OCI inputs. No host extraction or image execution occurred. The good OCI tar is already inside the original artifact ZIP and is not duplicated separately. |
| [Skill snapshot](artifacts/skill-snapshot.zip)                       | Byte-preserved installed skill Markdown/Python files, without caches. Archiving it is not a new skill installation or modification.                                                                                                                                    |
| [Reusable demo script](demo_release_evidence.py)                     | Creates a fresh private external output directory and invokes the snapshot's helpers and bundled fixture builders.                                                                                                                                                     |
| [Original demo bundle proof](demo-bundle-proof.json)                 | Delivered ZIP hash/size, CRC and member-hash verification.                                                                                                                                                                                                             |
| [Actual pre-save Actions status](pre-save-actions-status.json)       | Read-only status for the real branch head before this save; not a synthetic response. No dispatch occurred.                                                                                                                                                            |
| [Save gates](save-gates.json)                                        | Separates the real pre-save head, inherited verified release and later evidence-only save.                                                                                                                                                                             |
| `save-validation-receipt.json`                                       | Local frozen-install, type, format, policy and source/SQL preservation results.                                                                                                                                                                                        |
| `artifacts/save-checks.zip`                                          | Unchanged local save-check logs and independent evidence-scope review.                                                                                                                                                                                                 |
| `delivery-manifest.json`                                             | Hash and size of every file in this directory except the manifest itself.                                                                                                                                                                                              |

Standalone JSON may be formatted to repository standards, while original reports in archives remain byte-preserved. The previous [12 November demonstration](../release-evidence-skill-demo-20261112/README.md) remains unchanged; its 65-test snapshot and observations are historical, not overwritten by today's 178-test result.

## Demonstrations actually executed

1. **Older green CI is not current-head CI.** The actual Actions collector receives an in-memory fake API with an older passing run and no current-SHA run. It returns `no_run_for_exact_latest_sha` and dispatches nothing. A second fixture explicitly records branch drift during collection.
2. **The merged filesystem determines installed tooling.** A synthetic lower layer retains global npm bytes and a pnpm shim. A later layer removes both using whiteouts. Descriptor hashes/sizes, DiffIDs, nested indexes, linked SLSA v1 declarations, installed fixture lodash 4.18.1 and the Recharts dependency link pass their selected static expectations. Unsigned provenance is still not trusted source proof.
3. **Changed archives and OCI blobs fail closed.** The original ZIP passes identity, CRC and separately checked required-member expectations. A one-byte, equal-size change fails identity before extraction. Tampered OCI blob bytes fail their content digest.
4. **Dangling tools still count as present.** A pnpm link to a nonexistent target in configured PATH fails runtime-tooling absence.
5. **Different-image liveness cannot transfer.** A deliberately mismatched synthetic loaded-image config identity fails comparison against the exported OCI config. No actual Docker liveness proof was supplied.
6. **Receipts are not overwritten.** Reusing an existing OCI report output is refused and the previous report's hash stays unchanged.

A helper's expected `FAIL` is a successful negative demonstration, not a finding in the real Circles application. A synthetic `PASS` is scoped integrity/static-expectation evidence, not a clean or deployable image.

## Reproduce outside the checkout

From the repository root:

```bash
umask 077
work=$(mktemp -d)
python3 -m zipfile -e docs/release-evidence-skill-demo-20261113/artifacts/skill-snapshot.zip "$work"
python3 -m unittest discover -s "$work/circles-admin-release-evidence/scripts" -p 'test_*.py'
python3 docs/release-evidence-skill-demo-20261113/demo_release_evidence.py \
  --skill-dir "$work/circles-admin-release-evidence" \
  --output-parent "$work"
```

The demo itself uses no network, GitHub CLI, Docker, scanner, database or credentials. Synthetic executable-shaped image entries are never executed or extracted into the host filesystem. Each invocation creates new private outputs; previous receipts are preserved.

## Real branch observation and saving boundaries

The read-only pre-save helper observed branch `fix/admin-security-outstanding` in private repository `mattwms76/Circles-Admin` at exact head **`d1378f8644fe5b5753aff52d0f8eed693d0088ff`** with **no Actions run for that exact SHA** and no branch drift. Its exact-SHA collection was complete; recent branch history was bounded to five runs. The precise observation time and complete reduced response are in `pre-save-actions-status.json`.

The workflow at that SHA triggers on pull requests targeting main, pushes to main, RC tags matching `v*-rc.*` and manual dispatch. An ordinary push to this existing fix branch is not a configured push trigger. No workflow dispatch, rerun or cancellation was performed. No uninspected PR event history or future Actions result is asserted.

The user authorized committing and pushing this task's work at **2026-11-13 13:34:07 UTC**. This save is confined to today's evidence directory and a navigation/status addition in `TODO.md`. It does not authorize a merge, tag, release, signing operation, credential/provider/account change, SQL replay, deployment or persistent monitor. Original archive bytes and prior evidence are preserved.

The inherited built/scanned source remains **`d79b13a1ad1054426c58dc72e819776577956d4f`**, with inherited platform manifest **`sha256:858be64d6ba3dfffbb8d999f0d4c1f6485b2caadc7b13c51ad102211407ac04b`**, according to the preserved [release verification](../release-verification-20261112/README.md). Those are inherited repository claims, not image proof newly performed here. Today's synthetic revision is a fixture, not that application source. The later save commit is not itself rebuilt, rescanned or signed.

Application source, Docker/dependency/lock/workspace/workflow inputs, certificates and exact prepared SQL remain unchanged. Auth/authority remain recorded as installed and Home as pending. Residual OS risk, trusted signing, release approval and every whole live phase stay open. The resulting commit and remote-blob verification are recorded externally after push, avoiding a recursive self-SHA commit.
