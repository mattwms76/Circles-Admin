**Author:** Grok.

# Remaining features — coordinated implementation plan

**Request:** implement G01–G29 from the current incomplete-feature inventory, 5 December 2026.  
**Starting Git base:** `87a2ac8ff4b31c4d709077f4e4c792cce51a0c37`, with the complete uncommitted AUD-01–17 remediation and ten-file cleanup preserved. The verified pre-feature tree is archived privately outside the repository. Baseline evidence: 1,168 Vitest tests, 66 Python tests and all eleven finite verification stages passed.

## Scope and shared invariants

Implement current missing code, additive candidate contracts and isolated acceptance tooling. Preserve independent durable operator/session/application/provider checks, exact source roles and resource boundaries, parent-first locking, append-only audit, canonical bound request IDs/replays, MFA freshness, account-scoped UI state and demo isolation. Do not replace these with feature flags, browser-cache authority, generic CRUD, consumer impersonation or arbitrary database URLs.

Existing migration history, prepared SQL and captured-source artifacts retain their bytes. Any successor is new and additive; source/schema successors must be derived from the actual selected app contract rather than invented to make a fixture ready. Local installation/testing of synthetic candidates is not historical approval or production activation.

Matt's “1 yes” authorizes coordinated Circles app/backend repository edits alongside Admin. On 5 December 2026 at 16:49 UTC, “use all four defaults” explicitly approved human-review-only report thresholds, an operator-approved badge distinct from KYC/authentication, paused circles denying new posting/live activity while preserving authorized reads, and assigned review work surviving logout while abandoned self-claims remain reclaimable. These choices are approved, not pending; their implementation and exact-source local validation are a separate phase from the earlier receipts.

## Independent implementation and validation

| Items   | Scope                                                                                                                                                                                                      |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G01     | Readiness-aware local/shared saved-view Load availability and accessible disabled reason; preserve downstream gating, demo behavior and stale-response suppression.                                        |
| G02/G03 | Sanitized producer-shaped unexpected constraint/index classifications and focused regressions; preserve read blockers and privacy.                                                                         |
| G04/G05 | Reader-safe catalog probes, named native-read semantic errors and regression coverage; preserve native mutation mapping and HTTP no-store behavior.                                                        |
| G16     | Actual isolated sole-session loss/provider invalidation/expiry and valid-second-session handoff lifecycle assertions.                                                                                      |
| G17     | Strengthen automated Connection/Ctrl+K/dialog/IME-focus coverage; actual manual assistive-technology/device evidence remains distinct and open.                                                            |
| G18     | Deadline/error/drain/readiness and held-request child-process shutdown acceptance; repair only confirmed lifecycle defects without changing configured host assumptions.                                   |
| G29     | Add current-stack synthetic dump/restore acceptance including private grants/RLS/native/session/optional dependencies, without rewriting historical baseline backup evidence or accepting deployment DSNs. |

Exclusive owners may execute focused credential-free tests. Parent owns cross-module integration, central verification inventory and package/CI wiring, final source/type/test/build checks, exact-base patch packaging and the single final read-only integration review. Comparable independent work runs through a deterministic workflow; overlapping files are edited in a serialized chain.

## Coordinated product and source work

| Items   | Dependency / intended implementation                                                                                                                                                                    |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G06/G07 | Coordinated app/backend feature-setting and report-review-threshold consumers plus reviewed admin enablement path; requires actual app checkout and agreed semantics.                                   |
| G08     | Narrow non-identifying source-backed metrics with explicit definitions and authorized scope; never describe retained records as DAU/event history.                                                      |
| G09/G10 | New sealed executor/capability/dispatch successors for suspension/reinstatement and standalone takedown, with exact actor/resource/replay and lifecycle contracts; no activation by draft routine name. |
| G11     | Actual app-derived hold/appeal schema successor and additive restoration replay authorization, with full isolated API/SQL new-call/replay tests.                                                        |
| G12     | Agree/document offline-assignment durability and implement only any needed additive origin/durability distinction.                                                                                      |
| G13/G14 | Source-backed verification and circle pause only against the confirmed app product/authority/enforcement contract; no misleading admin-only overlay.                                                    |
| G15     | Separate least-privileged deployment automation after provider/target/protected-approval selection; existing validation CI stays validation-only.                                                       |

## External acceptance and release prerequisites

| Items       | Required evidence / action                                                                                                                                                                        |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G19/G20     | Actual hosting drain and monitoring/collector acceptance, supported by local testable contracts rather than claimed deployed behavior.                                                            |
| G21         | Reconcile historical installer approval/hash discrepancy and obtain authorized fresh installed catalog/capability evidence. Never replay the old installer or mark a source pin as live approval. |
| G22         | Real signed non-production TOTP/provider/session/operator/application acceptance and hook review.                                                                                                 |
| G23/G24/G25 | Actual selected hosting/checkpoint/publication, dedicated secret/connectivity setup and current owner/subject enrollment evidence. Establish existing owner state before any one-time bootstrap.  |
| G26         | Approved real-account browser/iOS/Android interoperability and lifecycle/device journeys.                                                                                                         |
| G27         | Matching exact-source remote CI/OCI and branch-protection evidence after authorized saving.                                                                                                       |
| G28         | Approved actual proxy/HTTPS/TLS/origin topology and fleet-wide edge limits, including adversarial forwarded-header and disconnect acceptance.                                                     |

The supplied Supabase Management credential is read-only and does not authorize mutations. No production migrations, role/password/account/provider changes or deployment are performed without the appropriate separate capability and exact-payload approval. An unavailable account/device/target remains explicitly incomplete; local tests and prepared runbooks cannot substitute for real external acceptance.

## Status

The independent local implementation phase is applied. G01–G05 have focused rendered/producer/service regressions; G16 now has 29 actual handoff SQL/service groups plus the seven existing step-up groups; G18 repairs unsuccessful pool-close exit handling and adds four opt-in real HTTP/signal child cases, now required by `pnpm test:all`. The complete PostgreSQL inventory now includes the hardened base/optional dump/restore rehearsal and its 18 Python safety tests.

G17's automated coverage includes Connection, Ctrl+K/Meta+K, modal ownership and both native composition flags and legacy key-code 229 across drawer, App, search and shared dialog handlers. The final focused suites passed 34 rendered tests. The single integration review's native-fallback finding was reproduced and corrected. This does **not** close manual supported-device keyboard/touch/reflow/screen-reader/OS-IME acceptance.

G29's actual synthetic restore covers owners/ACLs/catalog/rows/sequences, private source/native/session/identity authority, intentional restored-session invalidation, discarded step-up data and optional hold/appeal fidelity. It does **not** close selected-provider backup/restore compatibility, storage/Auth consistency, cadence/retention/RPO/RTO, or G11 source-schema and replay successors.

The coordinated phase now adds G06's five-setting v2 app admission/upload-claim rechecks and fail-closed server enablement; G08's nine privacy-scoped retained-record metrics, fresh step-up, account-affine UI and export; G09/G10's sealed suspension/reinstatement and standalone post takedown; and G11's exact hold/appeal readiness, restoration and seven-field replay binding. The accepted current-source successor derives from 59 unchanged SQL files at app b22afaf8, with 49 source tables and four explicitly excluded incompatible/external histories. Historical 27-table captures, pins and installers are preserved; the new current-source binder does not replay historical 004. The new app operations 0061 and recovery inventory use the same closed marker-selected catalog contract, including finite Admin identity and optional old-hold overlays. These are local implementation and disposable SQL evidence, not installation or external platform recovery certification.

The single read-only integration review's operational overlay and cohort-specific RLS-diagnostic findings were repaired. Shared strict app fixtures now replay the unchanged self-contained source cohort and clean up owned resources even on setup/assertion failure. Three obsolete successful-takedown expectations now assert the existing author-deletion refusal and rollback without weakening production protections; the existing app restore no-op preserves author tombstones, while the new Admin-native restore refuses them. Final exact-source validation and combined local HTTP outcomes are recorded separately in the delivery report, with synthetic authentication/provider issuance clearly identified.

G07/G12/G13/G14 are now approved and under local implementation. The new phase uses additive app product fields and exact operational successors, a separate bounded threshold reader, sealed desired-state badge/pause operations and explicitly classified self/assigned/legacy review origins. Exclusive schema and feature owners run in parallel before operational integration; the parent integrates common types, Admin controls, exact source/capability gates, replay and HTTP acceptance. Earlier archives and receipts remain unchanged and do not certify these new edits.

G15 still requires the deployment provider/target and protected release model. G17 manual accessibility, G19–G28's external installation/provider/account/device/hosting/CI/ingress gates and G29's actual current-49/provider recovery remain open where their specific evidence is unavailable. G06 stays default-off absent independently matched real deployment/enforcement receipts; synthetic positive tests cannot activate it. No production SQL, account changes, provider changes, deployment, publication, commit or push is performed in this local phase. No blanket all-29-complete claim is made.
