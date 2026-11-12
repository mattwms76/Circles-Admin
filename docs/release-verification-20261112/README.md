# Circles Admin verified release evidence — 12 November 2026

The verified application source is **`d79b13a1ad1054426c58dc72e819776577956d4f`**, branch `fix/admin-security-outstanding`. [Hosted Security validation run 43226435930](https://github.com/mattwms76/Circles-Admin/actions/runs/43226435930) passed every configured step, including 930 tests. The new OCI was independently recovered, verified and scanned. Its final runtime has no global package-manager trees/shims and uses Recharts-resolved lodash 4.18.1. The scan reports **zero language findings and 219 OS records**; the image is not clean or release-approved.

This directory is saved by a later **documentation/evidence-only commit**. That saving commit does not relabel the built/scanned source as its own SHA, trigger a deployment, authorize a merge or close the remaining live gates. No application, dependency, Docker, workflow, SQL or provider contract was changed to save this work. The `sourceModified=false` and clean-worktree fields inside the preserved verification receipts refer to the completed verification task before this subsequent authorized saving operation.

## Reports and phase status

- [Complete exact-source verification report](release-verification-report.md) records the new digest, executed-image linkage, original scan, provenance limits and all seven phases.
- [Hosted validation receipt](hosted-security-results-d79b13a.md) records the passing run and uploaded artifact.
- [Machine-readable release gates](release-gates.json) keeps residual OS risk, trusted signing, Home, credential containment and live rollout open.
- [Independent workflow evidence review](workflow-evidence-review.md) describes OCI/runtime/source/trust pitfalls; its pending new-artifact references are historical and superseded by the final report where evidence is now complete.
- [Independent rollout gate review](rollout-gates-review.md) records declarative missing-input requirements and installed/pending SQL hashes. Its status-document corrections are now incorporated in the living TODO, deployment checklist and security README where applicable; original review wording remains historical.

The later [release-evidence skill demo and live status save](../release-evidence-skill-demo-20261112/README.md) preserves four synthetic examples, the user-added skill snapshot and actual status checks for a06a9ac at 14:52 UTC and 19:14:29 UTC. That commit had no exact-SHA run; an older passing run does not make it green. The subsequent save does not replace or relabel this directory's d79b13a image/scan evidence and does not close any live phase.

The three supplied prior-task reports are retained under `inherited/`. They are unchanged historical receipts: their parent SHA and then-pending proof statements are not current-source claims, and the credential plan remains unexecuted. Original historical reports are not rewritten to appear as live acceptance.

## Complete preserved artifacts

[Compact verification evidence bundle](artifacts/release-evidence-bundle.zip) preserves all 77 delivered review/evidence files, including unchanged scan JSON, all descriptor/DiffID/source/package proofs, inventories, original SPDX/SLSA statements, complete hosted logs, finite verification utilities, independent reviews and labeled baseline reports. Consult its `BUNDLE-README.md` and `delivery-manifest.json` for per-file hashes. Its inherited source patch is already represented in d79b13a and must not be reapplied. Scanner binaries, caches, duplicate layouts and executable extracted image files are not repository source and are excluded.

[Complete original hosted evidence ZIP](artifacts/security-validation-evidence.zip) is the recovered **99,750,328-byte** artifact `13948367934`, preserved byte-for-byte. Its SHA-256 is:

```text
0ee085cc9378f3f7caa5be39b48c946f3bdd9bd7f791c7be0d44bef489b956bd
```

It contains the complete OCI tar plus `pnpm-audit.json`, `security-runtime.json` and `security-image.json`; archive hash/size and ZIP CRC verify. This private-repository copy preserves the full image beyond the GitHub Actions artifact expiry of **26 November 2026 at 13:25:33 UTC**. The binary is below GitHub's per-file size limit; no registry publication or GitHub Release was created.

The actual **linux/amd64 platform manifest**, not its archive/index/config/attestation digest, is:

```text
sha256:858be64d6ba3dfffbb8d999f0d4c1f6485b2caadc7b13c51ad102211407ac04b
```

The verified config `sha256:258ec136ac2e591a1b6825af72d15184d7e73952d22efde85bf9990ef4eb0084` matches the hosted executed-image config. All 17 OCI blobs/descriptors and uncompressed layer DiffIDs verify. Static whiteout-aware inspection and comparison of all 1,051 installed lodash files confirm the two targeted repairs.

## Still-open gates

The MiniZip critical is non-applicable only to the byte-identical installed Debian libz binary; no blanket suppression or risk acceptance was applied. Other OS dispositions and four UNKNOWN records remain open. Actual SLSA v1 VCS/Dockerfile declarations match d79b13a, but both statement subject arrays are empty and no trusted signature was verified. Phase 4 is partial, not release-approved.

Auth/authority and earlier native/index SQL are installed and must not be replayed. Home remains pending its unchanged privileged-installer guard and no unavailable-path retry was made. Catalog observations are inherited metadata, not freshly verified deployment/account behavior. Credential reset/revocation, eligible leaked-password protection, existing target/secrets/operators, staging, real acceptance, production publication and monitoring remain unperformed and separately gated. No production/customer fixtures, role elevation or guessed runtime identity was introduced.
