# Circles Admin release verification — d79b13a

**The new exact-source hosted build and OCI rescan are complete. The runtime-tooling and lodash remediation is verified in the new image. Release approval and live rollout remain blocked.** The unfiltered scan contains zero language-package findings and 219 operating-system package/CVE records; the image is not certified clean. No source repair was repeated, and nothing was merged, published or deployed.

Author: Manus AI. Verification date: 12 November 2026. Repository: `mattwms76/Circles-Admin`. Branch: `fix/admin-security-outstanding`. Exact source: `d79b13a1ad1054426c58dc72e819776577956d4f`; parent: `61f71b239f1bbe54f89c59af82d725fc5fa1b990`; Git tree: `39001f33a7ec142a637dc108b98bb1032fb97edc`. The local clone and remote branch match, and the worktree stayed clean. Pre-push statements in inherited reports are historical and superseded by this source receipt.

## New hosted verification passed

[Security validation run 43226435930](https://github.com/mattwms76/Circles-Admin/actions/runs/43226435930), attempt 1, was dispatched exactly once on the authorized branch and exact SHA. Job `131210718379` passed in 275 seconds. Every recorded step, including cleanup and artifact upload, reports success. This is new d79b13a evidence, not parent-run evidence relabeled for the candidate.[1]

The hosted checks passed pinned Node 22.23.4 / pnpm 10.34.5 frozen installation; release-security policy; all three TypeScript configurations; **930 Vitest tests across 74 files**; Python suites of five and 26 tests plus the static policy contract; formatting; client/API build; the 14-assertion isolated production-only smoke; the full dependency audit with all advisory counts zero; OCI export with SBOM and max provenance; attestation-presence assertions; and container policy/liveness checks. These are credential-free/source/container tests, not provider, account or native production acceptance.

Final run/jobs metadata, each step's outcome/timestamps, full logs, normalized proof lines and the uploaded audit are retained. Initial empty API reads and CLI color-framing issues were capture failures, not workflow failures; the reader was corrected without a duplicate dispatch.

## Actual immutable image and recovered artifact

The complete artifact `security-validation-evidence`, ID `13948367934`, is recovered locally. Its **99,750,328 bytes** match GitHub's size and archive SHA-256 `0ee085cc9378f3f7caa5be39b48c946f3bdd9bd7f791c7be0d44bef489b956bd`; ZIP CRC passes. All four expected files are present: audit, source/runtime receipt, executed-image receipt and complete OCI tar. Remote artifact expiry is **26 November 2026, 13:25:33 UTC**; the delivered original archive preserves this evidence independently of that retention window.[1]

The selected deployment platform is **linux/amd64**. Its actual platform image manifest is:

```text
sha256:858be64d6ba3dfffbb8d999f0d4c1f6485b2caadc7b13c51ad102211407ac04b
```

Its config digest is `sha256:258ec136ac2e591a1b6825af72d15184d7e73952d22efde85bf9990ef4eb0084`. The archive, OCI tar, index and config hashes are not interchangeable with the platform manifest. Full archive/index identities and the complete verified descriptor graph are in `evidence/oci-verification.json`.

All **17 OCI blobs**, referenced descriptor sizes and each uncompressed layer DiffID verify. Ordered, whiteout-aware static reconstruction contains 19,755 paths and records eight whiteouts. The original archive and OCI layout remain unchanged; only the scan-only index selects the original application platform descriptor with byte-identical blobs.[4]

The workflow separately exports an OCI and rebuilds a `--load` image. Here the recorded executed image's config digest **exactly matches the OCI config**, including the verified rootfs DiffIDs. That bridge supports attribution of the hosted Node 22.23.4, configured/observed UID 10001, read-only/network-disabled execution and liveness checks to this OCI's runtime filesystem/config. It is not a signature or deployed database/account proof. Context differences in the two builds are recorded rather than assumed away.

## Remediation proved in the final filesystem

Global npm and Corepack trees, the Yarn tree, and all seven npm/npx/Corepack/pnpm/pnpx/Yarn/Yarnpkg shims are absent. Inspection also checks the image PATH directories and other exposed global manager locations, including dangling link entries. Lower-layer archive bytes can still contain deleted tools; the claim concerns the **final merged runtime**, not deletion from inherited blobs.

There is one installed full lodash package, **4.18.1**, and no stale 4.18.0 path or package. Recharts' virtual dependency link resolves to that installed copy. Every one of its **1,051 packaged files** matches the previously approved registry tarball, with no missing, extra or mismatched files. The freshly retrieved tarball matches registry SHA-512/SHA-1 and the inherited approved SHA-256 `696942c2a488c9d7428e9ca5f12ccf03b52de01dcdbfe4d4751d392f0491ae16`. This is package-byte correspondence, not package-signature verification.[5]

Node's static binary hash remains `94efd062ed066c1a0b332e18249859c905e920eeada5df55d24c99b919629a90`, matching the inherited amd64 baseline. The entrypoint, application output and bundled Supabase root CA are retained. The CA's image bytes match the exact approved source. A verifier initially assumed an OS CA-bundle path that this image does not contain; source/build inspection established the actual `/app/dist/certificates/supabase-root-2021.crt` contract, and only that unsupported assumption was corrected. No TLS source or image change was made and no live TLS handshake is claimed.

## Fresh scan: targeted language findings gone, OS gate still open

Checksum-verified official **Trivy 0.76.2** scanned the selected original manifest from 13:34:41 to 13:34:49 UTC. The scanner ran natively on this ARM64 sandbox and inspected the amd64 image statically; no Docker daemon or image execution was used locally. Its command includes OS/library packages, all severities and complete package inventory, an empty ignore file and no unfixed exclusion. It uses offline dependency identification while allowing the fresh database download. No private image, SBOM or provenance was sent to a public registry or transparency log.[2]

The database was updated at **07:01:33 UTC on 12 November**, freshly downloaded at 13:34:47 UTC and inside its next-update window. The report's config identity and every DiffID match the independently verified OCI. Raw result SHA-256 is `3f88320f5d783ee1cda20a913975bb62cb5dce0a8b299d6d0d397ad317fce762`.

The scan inventories 88 OS packages and 208 Node-package records. It reports **219 OS findings and 0 language findings**: 1 CRITICAL, 34 HIGH, 95 MEDIUM, 85 LOW and 4 UNKNOWN. These are package/CVE records, not 219 distinct confirmed exploits. The 35 high/critical binary records represent 11 distinct CVEs. Scanner exit zero means completion; `clean=false` is retained.

The inherited parent scan reported 219 OS plus 24 language findings. The candidate's zero language result, direct manager-absence proof and exact lodash correspondence substantiate the two targeted repairs; there is no CVE-2026-2950 report against the installed application package. The baseline was not rescanned in this task. Its comparison is explicitly historical, though the two receipts show the same database update timestamp.

The reported critical **CVE-2023-45853** is specifically **not applicable to the installed Debian Bookworm libz binary**. The primary Debian page was refreshed: source version `1:1.2.13.dfsg-1` did not build affected MiniZip. The new installed package/version matches, its library hash is byte-identical to the previously inspected baseline (`7e2a72b4c4b38c61e6962de6e3f4a5e9ae692e732c68deead10a7ce2135a7f68`), and current static ELF inspection finds no affected MiniZip export.[3]

That conclusion is not a global suppression, a claim about renamed/nested implementations, or a disposition of distinct zlib gz\* findings. The raw scan is unchanged. Other high findings and four UNKNOWN records retain their open status; the prior vendor review's unresolved zlib version-range conflict remains unresolved. No new OS fix, broad CVE waiver or user risk acceptance was applied. Residual OS remediation/applicability and a responsible release-owner decision are still required.

## Provenance content present; trusted signing not verified

The new SPDX 2.3 predicate inventories **360 packages** and identifies Syft v1.51.0 and BuildKit v0.34.2. Both SPDX and SLSA v1 attestation manifests have OCI reference annotations matching the platform manifest. Actual SLSA v1 parsing finds exact d79b13a declarations in `buildDefinition.externalParameters.request.root.request.args.vcs:revision` and `runDetails.metadata.buildkit_metadata.vcs.revision`; the embedded Dockerfile bytes match the approved Git blob. The six hosted source hashes also match their exact Git blobs. The workspace override hash is recorded locally because the hosted receipt omits that file.[6]

Both in-toto statements still have **empty subject arrays**; the SLSA builder ID is empty, no signature fields were found in the inspected artifact, and no cryptographic signature was verified. Correct source declarations, annotation linkage and byte integrity are useful evidence, but are not trusted image-subject-bound signing. Existing authorized signer/trust material and a reviewed subject-bound route are still missing. No signing key, forged signature, public transparency entry or altered workflow was created.

## Seven phases after this continuation

**1 — Credential containment: blocked.** The rotation plan is prepared only. The owner-password/PAT consumer inventory, independent owner access, protected replacement destinations, exact token identity, maintenance/drain/recycle/recovery authority and cutover acknowledgements are not supplied. No credential was reset or revoked. The exposed PAT should be revoked after a protected replacement and coordinated consumer cutover; old pooled sessions must not be assumed dead.

**2 — Target and access: blocked.** Current `webdev.config GET config` returns `not_attached`. No existing staging/production resource, approved origins/ancestors/ingress topology, secret destination, nominated existing operators or rollback owner is available. No replacement app, identity or first-user promotion was created. This result does not prove no external deployment exists; it proves no usable attached target here.

**3 — Database/Auth: partial, unchanged.** Inherited 12 November ~08:45 UTC catalog evidence reports schema/native-write/auth-intent/authority readiness true and zero parity issues, with Home false. This task did not refresh live catalogs or query accounts. Installed parity/index/auth/authority SQL was not replayed. The unchanged approved Home payload stays pending its existing privileged execution path; no retry or privilege grant occurred. Historical Free-plan leaked-password protection remains a separate entitlement/owner decision, not an enabled feature.

**4 — Immutable release: technical components advanced; whole phase remains partial.** Exact-source hosted checks, complete artifact recovery, new actual manifest/config, merged-runtime repair proof and attributable scan are now complete. Residual OS risk, trusted subject-bound signing and exact merge/release approval remain open. Read-only route review finds current main `e64f187060edaa5a00d70cecc0c86b52ae4ba1be` is already contained in this branch: zero main-only and three candidate-only commits. No PR, merge, tag, release or registry promotion was performed. Any source change requires new exact-source evidence.

**5 — Staging: blocked, not deployed.** It requires the exact existing target/image approval and dedicated restricted `circles_admin_runtime` secret with verified TLS, app identity and origins. Coordinated API/frontend deployment and stale-client handling must precede distinct deployed health, readiness, session and bounded snapshot proof. Owner/mobile-runtime/service-role credentials are not substitutes.

**6 — Real acceptance: blocked, not performed.** Nominated existing provider/MFA/operator accounts and approved staging scope are missing. Logout/revocation/cross-tab/permission loss/private exports and two-operator settings races require real acceptance; authenticated GET side effects must be covered by that scope. Native writes additionally require exact approved targets/payloads. No production fixtures, real account writes or automatic retries were used.

**7 — Production/closeout: blocked.** No accepted production release, exact publication approval, observation/alert/rollback owner or approved immutable rollback target exists. No publish or monitor was started. Audit/revocation history and installed protections remain preserved. Persistent monitoring is a separate approved automation setup, not a sandbox polling loop.

No whole phase is reported complete. Missing live inputs are recorded declaratively in the bundled `rollout-gates-review.md`; no questions, guessed targets or unsafe unblock actions were issued. Repository living-status corrections are recommendations in that external receipt, not unapproved source edits.

## Delivered evidence

The compact review bundle contains the original new scan, inventories, complete verification receipts, source/route/attachment records, unchanged attestations, package correspondence proof, hosted logs, the independent workflow/rollout reviews and labeled inherited baseline reports. The separately delivered original hosted ZIP contains the complete OCI tar and its three companion receipts; verify it against the archive hash above. Verification utilities are included as evidence of the performed method, not as instructions to replay production operations.

The source remains on d79b13a with a clean worktree. No production data, account, credential/provider setting, SQL, purchase, privilege, deployment, publication or persistent monitoring change occurred.

## References

[1]: https://github.com/mattwms76/Circles-Admin/actions/runs/43226435930 "Exact d79b13a hosted Security validation run"
[2]: https://github.com/aquasecurity/trivy/releases/tag/v0.76.2 "Official Trivy 0.76.2 release"
[3]: https://security-tracker.debian.org/tracker/CVE-2023-45853 "Debian MiniZip applicability notes for Bookworm zlib"
[4]: https://github.com/opencontainers/image-spec/blob/main/layer.md "OCI filesystem layer and whiteout specification"
[5]: https://registry.npmjs.org/lodash/4.18.1 "Official lodash 4.18.1 package integrity metadata"
[6]: https://docs.docker.com/build/metadata/attestations/slsa-provenance/ "BuildKit provenance content and SLSA version distinctions"
