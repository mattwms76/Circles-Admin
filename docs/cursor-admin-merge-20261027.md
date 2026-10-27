# Cursor admin branch merge — 27 October 2026

## Scope and ancestry

The owner requested merging `cursor/admin-panel-fixes-df17` into the standalone admin `main`, resolving conflicts without losing the local security work.

- Local security parent: `ea8f725e9e7be59d017a57ffb3e1286f9e42bcb9`.
- Incoming Cursor parent: `909a0cf7f7534e9646d0ea320d17045efa2ea671`.
- Common ancestor / GitHub main observed before the merge: `42b65063f8f09f2046df604f9f610cd036f2181f`.

This is a normal two-parent merge, not a reset, rebase, force push, or replacement of either history. No mobile working copy was changed.

## Conflicts and integration resolutions

The five textual conflicts were resolved in `README.md`, `TODO.md`, `client/src/admin/useAdmin.ts`, `docs/database-audit-20261027/migration-notes.md`, and `server/_core/index.ts`.

The client combines Cursor's tab-scoped demo storage with cookie-only privileged authentication, retired bearer-storage cleanup, request epochs, cancellation, immediate logout UI clearing, bounded remote revocation, and protection against late logout results. Logout clears both the new session demo storage and the legacy local demo storage. The existing stalled-logout regression now asserts both stores are empty.

The server retains early production security headers, before-parser socket-keyed bounded authentication admission, provider-work leases and request-derived durable-session authority. It also incorporates graceful shutdown and draining readiness. Dedicated admin database usernames, safe reader/native error separation, accessibility/navigation fixes, private schema-error sanitization, current-account session controls, and the retired unused adapter are retained from Cursor.

Independent review identified one integration blocker: Cursor's additional route-level sign-in gate retained client-address keys without a global cap or whole-map expiry. The merge resolution adds a fixed 1,024-client cap, expiry pruning, bounded key length, validated positive budgets, no new client allocation on concurrency rejection, and idempotent release. Three new regressions verify cap/expiry behavior, concurrency rejection and invalid options. Its optional secondary proxy key cannot bypass the authoritative outer socket-only budget, which remains unchanged. Focused independent follow-up accepted the repair.

## Source inventory and fixture staging

The incoming manifest, authority mapping and selected-schema generator are retained byte-for-byte from the Cursor parent:

- App pin `db15a9a3531ce3d7c126085b838f9d8607e4ae5c`, tree `d4e523ca72f70657ab19090a90a55c33c6e31511`.
- 85 capability IDs, 70 production modules and 16 source-SQL records.
- Selected `circles_app` model: 27 tables, 183 columns, eight enums, 95 constraints and 74 indexes; eight named native actions remain separate from consumer authority.

Importing this pin is part of the requested branch merge; this task did not independently regenerate it from the separate mobile repository or certify its live deployment.

The historical 70-index fixture is preserved for prepared-maintenance rehearsals. A new socket-guarded helper stages exactly the four source-derived child indexes only inside the app-bound disposable source-runtime fixture before its assertions. It never executes `integration/applied-live-20261027/` histories. The maintenance catalog checker now expects the current 74-index **read** contract ready with zero non-native drift, while asserting the exact legacy native seal, all twelve known uninstalled-successor findings, and `sourceWritesReady=false`. It does not suppress findings or treat native writes as available.

## Verification

The complete credential-stripped verification runner passed every stage:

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

The separately affected prepared-maintenance runner also passed all 39 assertions on PostgreSQL 17.11 with its matching client after the catalog-stage adjustment. Its first invocation correctly stripped an inherited private library path and failed before assertions; rerunning with the runner's explicit `--psql-libdir` option exposed the old combined-readiness expectation. That expectation was corrected to distinguish read readiness from native-write readiness, and the exact affected fixture and strict types were rerun successfully. Both failed attempts remain private evidence with successful cleanup; they are not relabeled passes. The earlier successful full verification is reused rather than falsely described as rerun after a fixture-only correction.

Private verification logs are outside the repository under `/home/ubuntu/audits/circles-admin-cursor-merge-20261027-1700/`; raw logs and credentials are not committed.

## Database and deployment boundaries

The immutable approved installer remains exactly SHA-256 `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`. All seven pre-existing prepared SQL artifacts retain their pre-merge bytes and hashes.

The imported `integration/applied-live-20261027/` directory and later installation statements are **branch-reported historical records**, not a live catalog audit performed by this merge. The README and maintenance notes distinguish those reports from the earlier prepared-only security receipt. No imported historical SQL was run, no new live installation authorization is inferred, and historical source/fixture receipts are not silently rewritten as operational certification.

This merge performed no Supabase queries, production DDL/data/grant/role changes, provider/account actions, credential changes, runtime opt-ins, service restarts, deployment, or publication. Automatic publication remains disabled. Local copied-server and PostgreSQL fixture processes are isolated validation only, not the existing Preview or a deployment. Real account/MFA/browser, edge, Docker/OCI and hosted exact-source CI outcomes remain outside this receipt.

## GitHub saving

The merge is saved on local `main` after verification. The earlier push of its security parent was rejected because the project's GitHub App lacked permission to create `.github/workflows/security.yml`; pulling or resolving conflicts does not grant that permission. A local merge commit is not proof of GitHub main equality or a Manus checkpoint. Final delivery must state the actual push result; no workflow is removed, no repository permissions are changed, and neither history is rewritten to bypass that gate.
