**Author:** Grok.

# Cursor admin branch merge — 27 October 2026

## Scope and ancestry

The owner requested merging `cursor/admin-panel-fixes-df17` into the standalone admin `main`, resolving conflicts without losing the local security work.

- Local security parent: `ea8f725e9e7be59d017a57ffb3e1286f9e42bcb9`.
- Incoming Cursor parent: `909a0cf7f7534e9646d0ea320d17045efa2ea671`.
- Common ancestor / GitHub main observed before the merge: `42b65063f8f09f2046df604f9f610cd036f2181f`.

This is a normal two-parent merge, not a reset, rebase, force push, or replacement of either history. No mobile working copy was changed.

## Conflicts and integration resolutions

There were exactly five textual three-way conflicts: `README.md`, `TODO.md`, `client/src/admin/useAdmin.ts`, `docs/database-audit-20261027/migration-notes.md`, and `server/_core/index.ts`. The sections below identify the competing parent positions and the resulting combined contract. The bounded inner sign-in admission and 70-to-74 fixture alignment described after them were integration repairs made without an additional textual conflict; they must not be recast as sixth and seventh conflict-marker resolutions.

### `README.md` — source-model status versus security/prepared-maintenance receipt

- **Local security parent (`ea8f725`) position:** retained the prior accepted app pin (`199224…`), 84-capability/70-index inventory, the prepared-only 70-to-74 child-index proposal, the 29-finding security-remediation receipt, and the final local synthetic PostgreSQL 17.11 / 39-check evidence. It explicitly left operation, current catalog state, and prepared-SQL application unconfirmed.
- **Cursor parent (`909a0cf`) position:** replaced the model declaration with app `db15a9a3531ce3d7c126085b838f9d8607e4ae5c`, tree `d4e523ca72f70657ab19090a90a55c33c6e31511`, 85 capabilities, and 74 source indexes; it also stated that later migrations had installed related child indexes, reader/handoff material, and other outcomes, and foregrounded a PostgreSQL 16.15 rehearsal.
- **Combined resolution and preservation reason:** the README now carries the newer 85-capability/74-index _source_ contract and preserves the local security-remediation and PostgreSQL 17.11 evidence. Every incoming installation, credential, reader, handoff, or applied-history statement is labelled **branch-reported historical installation record**, not a fresh provider/catalog/deployment verification by this merge. The earlier PostgreSQL 16.15 receipt remains historical for earlier draft bytes; it is neither discarded nor substituted for the local 17.11 fixture result. The prepared drafts remain non-executable here, and the immutable approved installer remains `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`.

### `TODO.md` — closure checkmarks versus open operational gates

- **Local security parent position:** kept the prepared-maintenance execution gate open pending exact-payload approval, current owner/catalog verification, coordinated 70-to-74 contracts, and a concurrent-index-safe execution path. It added the detailed 29-remediation outcome register, including cookie-only logout/account-safety work, bounded outer authentication work, prepared-only database evidence, unresolved FK/workload/design decisions, and its then-recorded 388-test/51-file outcome.
- **Cursor parent position:** marked a live catalog follow-up complete, described four empty-table child indexes, review handoffs, and the mobile feature reader as installed, recorded the 74-index model and existing provider-link/runtime-password conditions, and updated the app re-pin/fixture-successor history.
- **Combined resolution and preservation reason:** the security outcome register and open deployment, provider, owner, workload, and prepared-draft gates remain intact. The incoming items appear only under **“Branch-reported later installation history”** and do not close any of those gates: the merge did not query the catalog, install SQL, provision identities, configure runtime state, or verify the report. The merged integration checklist additionally records both parents, the five textual conflicts, and the historical 402-test/53-file evidence without asserting a new checkpoint, CI, or live result.

### `client/src/admin/useAdmin.ts` — demo storage and privileged-session/logout contract

- **Local security parent position:** defined `LEGACY_AUTH_STORAGE_KEY`, `LOGOUT_REVOCATION_TIMEOUT_MS`, `removeLegacyAuthStorage`, `clearLocalAdminWorkspace`, and empty `authHeaders()`. It used request epochs plus `AbortController` tracking to cancel stale work, cleared live UI before attempting remote revocation, bounded that attempt to five seconds, and prevented an old logout completion from changing a later login’s UI. Its local demo key was `STORAGE_KEY = "circles-admin-demo-v1"`.
- **Cursor parent position:** introduced `demoStorage()` and session-scoped demo persistence/read fallback, but imported `COOKIE_NAME`, parsed `sessionStorage["circles-admin-cookie"]`, and constructed an `Authorization: Bearer …` header through `authHeaders()`. Its simpler logout cleared the marker only after the remote request and did not retain the local request-abort/epoch protections.
- **Combined resolution and preservation reason:** `demoStorage()` and session-scoped demo persistence are retained, with a fallback read from the prior local store for compatibility. The imported `COOKIE_NAME`/bearer-header path is removed: `authHeaders()` deliberately returns `{}` and requests remain `credentials: "include"`, preserving cookie-only privileged authentication. Local cancellation, epochs, immediate UI reset, timeout-bounded revocation, and late-result protection are retained. `clearLocalAdminWorkspace()` now removes the legacy marker and **both** the session-scoped and legacy local `STORAGE_KEY` values, so logout cannot leave either demo workspace behind.

### `docs/database-audit-20261027/migration-notes.md` — 70-to-74 draft history versus reported later installation

- **Local security parent position:** stated that the three drafts were generated/local-only and not applied; treated the PostgreSQL 16.15 receipt as historical and the credential-stripped socket-only PostgreSQL 17.11 / 39-check rehearsal as the final local fixture evidence. It described the source contract at preparation time as 70 indexes, `002_high_priority_fk_indexes.sql` as producing 74, and the four unexpected-index readiness result as an intentional gate.
- **Cursor parent position:** said later migrations under different names covered related search-path, policy, and child-index outcomes; treated the source contract as 74 indexes, said draft 002 should not be applied on top of those indexes, and described actual execution in its record as PostgreSQL 16.15.
- **Combined resolution and preservation reason:** the notes retain both historical receipts with their distinct scopes and explicitly state that the final local 17.11 fixture result is not live/account proof. The 70-index readiness finding is preserved as preparation-era evidence; the accepted _source_ inventory expects 74. The incoming later-migration account is retained only as branch-reported history, not a current catalog finding, and future action still requires an authorized current catalog and explicit payload approval. No prepared file, imported `integration/applied-live-20261027/` statement, or immutable installer byte was executed or rewritten.

### `server/_core/index.ts` — early security admission versus graceful lifecycle wiring

- **Local security parent position:** imported `createHttpSecurityHeaders` and `createAuthAdmissionGate`, installed production headers, and mounted the socket-keyed admission middleware for `/api/admin/supabase/session` and `/api/oauth/callback` **before** body parsing and route-level validation. This preserves the global request/work budget before malformed, cross-origin, or provider-bound work can consume it.
- **Cursor parent position:** imported `markDeploymentDraining`, `closeAdminPool`, and `attachShutdown`; it changed the listen callback to attach graceful process shutdown, pool closure, and readiness draining after the server starts.
- **Combined resolution and preservation reason:** the final initializer keeps both import groups and both initialization paths: headers and the outer admission gate remain first, while `attachShutdown(process, { server, closePool: closeAdminPool, onDrain: markDeploymentDraining })` retains Cursor’s orderly drain/readiness and pool-cleanup behavior. The merge also retains Cursor’s dedicated runtime username, safe reader/native error separation, accessibility/navigation changes, private schema-error sanitization, current-account session controls, and removal of the unused adapter; none weakens the local request-admission or durable-session authority contract.

### Separate automatic semantic integration repairs — no additional textual conflict

1. **Inner sign-in admission map.** The conflicting `server/_core/index.ts` hunk concerns import and startup ordering; the separate route-level limiter is `server/admin/sign-in-admission.ts`. Its client-address map is now bounded by `maxTrackedClients` (default **1,024**), validates every budget as a positive safe integer, prunes expiry across the whole map before each decision, restricts keys to 128 characters (otherwise `"unknown"`), rejects new peers at capacity, and checks concurrency before retaining a new peer. Its lease `release()` is idempotent and cannot take in-flight work below zero. The committed focused regressions cover fixed-cap expiry reclamation, non-retention on concurrency rejection, double release, and invalid budgets. A trusted-proxy secondary key may still be enabled only for that inner limiter; it cannot bypass the independent outer `server/_core/rate-limit.ts` gate, which derives the key from the accepted socket, ignores forwarding headers, has its own 1,024-peer cap, and is mounted first.
2. **74-index source-runtime fixture stage.** The historical baseline fixture remains a 70-index fixture. In app-bound local rehearsal mode only, `scripts/rehearse-admin.sh` runs `scripts/rehearse-source-mobile-child-index-stage.ts` after the approved installer and `004_native_application_binding.sql` but before source-runtime proofs. The helper accepts only the disposable Unix-socket fixture, requires `REHEARSE_APP_BOUND_NATIVE=1`, confirms the 70 baseline, and stages exactly four source-derived non-unique child indexes—`messages.messages_author_idx`, `comments.comments_author_idx`, `reports.reports_reporter_idx`, and `moderationCases.moderation_cases_subject_user_idx`—to reach the current 74-index generated-source contract. The catalog checker then requires zero non-native drift for the 74-index **read** contract while preserving the exact legacy native seal, the twelve known uninstalled-`004` successor gates, and `sourceWritesReady=false`. This is isolated fixture staging, not a migration replay or evidence that `integration/applied-live-20261027/` was run.

The focused independent follow-up accepted these narrow repairs. The separate fresh pre-push run subsequently completed successfully; its evidence is recorded below rather than inferred from the review.

## Source inventory and fixture staging

The incoming manifest, authority mapping and selected-schema generator are retained byte-for-byte from the Cursor parent:

- App pin `db15a9a3531ce3d7c126085b838f9d8607e4ae5c`, tree `d4e523ca72f70657ab19090a90a55c33c6e31511`.
- 85 capability IDs, 70 production modules and 16 source-SQL records.
- Selected `circles_app` model: 27 tables, 183 columns, eight enums, 95 constraints and 74 indexes; eight named native actions remain separate from consumer authority.

Importing this pin is part of the requested branch merge; this task did not independently regenerate it from the separate mobile repository or certify its live deployment.

The historical 70-index fixture is preserved for prepared-maintenance rehearsals. A new socket-guarded helper stages exactly the four source-derived child indexes only inside the app-bound disposable source-runtime fixture before its assertions. It never executes `integration/applied-live-20261027/` histories. The maintenance catalog checker now expects the current 74-index **read** contract ready with zero non-native drift, while asserting the exact legacy native seal, all twelve known uninstalled-successor findings, and `sourceWritesReady=false`. It does not suppress findings or treat native writes as available.

## Verification

The following is the completed **historical** credential-stripped verification receipt for the merge; it passed every listed stage:

| Check                                                   | Result                                |
| ------------------------------------------------------- | ------------------------------------- |
| Frozen-lockfile installation                            | Pass                                  |
| Strict TypeScript and unused symbols                    | Pass                                  |
| Unit / DOM / local HTTP suite                           | 402 tests across 53 files, all passed |
| Git-scoped formatting                                   | Pass                                  |
| Release-security configuration                          | Pass                                  |
| Production frontend/server build                        | Pass                                  |
| Copied production-only dependency runtime               | 14 assertions, pass                   |
| Disposable PostgreSQL 17 source/security/native fixture | 84 PASS assertions                    |
| PostgreSQL runtime boundary                             | 18 PASS assertions                    |
| PostgreSQL executor sealing                             | 8 PASS assertions                     |
| Full dependency advisory scan                           | Zero advisories                       |
| Production dependency advisory scan                     | Zero advisories                       |
| Whitespace checks                                       | Pass                                  |
| Focused independent integration review                  | Pass                                  |

A fresh pre-push verification of committed `ebdbe9c627b90f30a3732048b78c5666b6ae4488` completed successfully on 27 October 2026. All 13 runner stages passed, including 402 tests across 53 files, strict TypeScript, formatting, build, production-only runtime smoke, all three PostgreSQL security boundary stages, both dependency scans and whitespace checks. The separate maintenance rehearsal passed 39 assertions with cleanup complete. Evidence is preserved privately under `/home/ubuntu/audits/circles-admin-prepush-20261027-1717/`; these were local credential-stripped fixtures, not production or hosted CI checks.

The separately affected prepared-maintenance runner also passed all 39 assertions on PostgreSQL 17.11 with its matching client after the catalog-stage adjustment. Its first invocation correctly stripped an inherited private library path and failed before assertions; rerunning with the runner's explicit `--psql-libdir` option exposed the old combined-readiness expectation. That expectation was corrected to distinguish read readiness from native-write readiness, and the exact affected fixture and strict types were rerun successfully. Both failed attempts remain private evidence with successful cleanup; they are not relabeled passes. The earlier successful full verification is reused rather than falsely described as rerun after a fixture-only correction.

Private verification logs are outside the repository under `/home/ubuntu/audits/circles-admin-cursor-merge-20261027-1700/`; raw logs and credentials are not committed.

On 28 October 2026, the owner requested pulling all GitHub changes. Incoming main `2b4ddec4f6c702591867215b394b8aedcf403923` was integrated with the existing local merge as `f0baee2e3bafc94cfb400b8c14be8600770a8450`. Its single `client/src/App.tsx` conflict was resolved by retaining focus-safe drawer/dialog helpers alongside incoming live section-only search, demo record search and record-filter clearing. Strict TypeScript, all 408 tests across 53 files, formatting and build passed; the focused independent integration review found no blocker. The source contracts and immutable SQL were unchanged by this later merge. Evidence is private under `/home/ubuntu/audits/circles-admin-pull-20261028/`. That pull performed no push, database action or deployment.

## Database and deployment boundaries

The immutable approved installer remains exactly SHA-256 `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`. All seven pre-existing prepared SQL artifacts retain their pre-merge bytes and hashes.

The imported `integration/applied-live-20261027/` directory and later installation statements are **branch-reported historical records**, not a live catalog audit performed by this merge. The README and maintenance notes distinguish those reports from the earlier prepared-only security receipt. No imported historical SQL was run, no new live installation authorization is inferred, and historical source/fixture receipts are not silently rewritten as operational certification.

This merge performed no Supabase queries, production DDL/data/grant/role changes, provider/account actions, credential changes, runtime opt-ins, service restarts, deployment, or publication. Automatic publication remains disabled. Local copied-server and PostgreSQL fixture processes are isolated validation only, not the existing Preview or a deployment. Real account/MFA/browser, edge, Docker/OCI and hosted exact-source CI outcomes remain outside this receipt.

## GitHub saving — historical state only

The merge is saved on local `main` after the historical verification receipt above. The earlier push of its security parent was rejected because the project's GitHub App lacked permission to create `.github/workflows/security.yml`; pulling or resolving conflicts does not grant that permission. This paragraph records that historical authorization gate only; the documentation update neither changes permissions nor asserts a later push result. A local merge commit is not proof of GitHub main equality or a Circles Admin checkpoint. Final delivery must state the actual push result; no workflow is removed, no repository permissions are changed, and neither history is rewritten to bypass that gate.
