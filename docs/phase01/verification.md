**Author:** Grok.

# Phase 0 and Phase 1 — Implementation and Verification

Date: 26 October 2026. Baseline source: `ec8ca9a18a7aaf8bffd6806010776d7916bc6f0c`. All changes are standalone-admin source changes and additive SQL preparation. No live Supabase migration, role/password/account provisioning, provider change, feature opt-in, or publication was performed.

## Delivered fixes

| Item             | Implemented boundary                                                                                                                                                                                                                                                                                                                          |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DQR-01 / Phase 0 | Separate public no-store `/api/ready`, bounded configured `SELECT 1`, short cache/single-flight, boolean-only response and category/error-class/validated-SQLSTATE telemetry. `/api/health` remains liveness. Live source reads fail closed on structural parity; actor/session/resource facts are never cached.                              |
| DB-BOUNDARY-01   | Pre-grant atomic runtime role/membership preflight, exact nonprivileged LOGIN posture, trusted schema-owner ADMIN-only creator exception, additive owner INSERT/promotion protection and one-time schema-owner-only existing-source owner routine. Preserves lower-role deletion and existing owner/audit records.                            |
| DA-AUTH-01       | One read-committed transaction/client for scoped pages/counts/home; volatile schema-owner boolean helper checks current app-bound durable/provider authority, then holds parent-circle shared lock and rechecks membership. No runtime direct source UPDATE; ordinary members retain content access, moderator directories remain restricted. |
| DA-LEGACY-01     | Live `user.status`, `user.verify`, `circle.status`, `post.status`, and `stream.end` return 410 after the safety gate but before auth/database lookup or overlay/audit writes. The old enforcement flag cannot revive them; demo-only contracts and supported named operations remain.                                                         |
| HD-01            | Exact prepared three-policy handoff catalog, literal predicates, correct commands/sole role/permissiveness and no extras. Denies unwanted UPDATE/TRUNCATE/REFERENCES/TRIGGER privileges; existing table/FK/owner/ACL/helper checks retained.                                                                                                  |
| AUD-SES-01       | SQL-generated six-digit UTC as-of text survives response, signed cursor and exclusive timestamp predicate. No JS Date millisecond truncation.                                                                                                                                                                                                 |
| AUD-SES-02       | Session actor/self/team/revoke queries derive application ID from the server. Foreign-app sessions remain absent/unrevoked; own-app siblings and zero-own-app operators behave correctly.                                                                                                                                                     |

## Executed checks

| Check                                                               | Result                                                                                                                                                                                                                  |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full Vitest suite                                                   | **311 tests / 41 files passed**                                                                                                                                                                                         |
| TypeScript                                                          | `pnpm check` passed                                                                                                                                                                                                     |
| Production build                                                    | `pnpm build` passed                                                                                                                                                                                                     |
| Changed-file formatting                                             | 45 delivered TypeScript/Markdown/JSON files passed at final check; later report-only files separately formatted                                                                                                         |
| Whitespace                                                          | `git diff --check` passed                                                                                                                                                                                               |
| Exact atomic bundle + source/Auth/native/enhancement local PG drill | **77 passing assertions**: 12 control-plane, 14 native parity, 11 Auth/RLS, 16 scoped read/concurrency, 1 audit exact-boundary, 4 app-session, 3 optional reader, 10 handoff, 6 prior export/session enhancement checks |
| Separate runtime-boundary drill                                     | **17 assertions passed**, including four dirty-preflight rollback cases and preservation of a legacy owner                                                                                                              |
| Separate executor-sealing drill                                     | Passed; clean callable/SET boundary plus retained membership/attribute/EXECUTE/foreign-schema-callable drift rejection                                                                                                  |
| Local unauthenticated HTTP                                          | `/api/health` 200; unconfigured `/api/ready` 503; `/api/admin/session` 401; all no-store                                                                                                                                |
| Retired-action local HTTP                                           | 10 tests across route fixtures passed; raw top-level/envelope retirement avoids auth/pool calls, and cross-origin requests stay 403                                                                                     |

The PostgreSQL harness strips credentials, initializes disposable UTF-8 local fixtures, explicitly configures and asserts no TCP listener, grants fixture-only statistics visibility for observed lock waits, and removes the cluster on exit. It uses a non-superuser owner matching the reviewed Supabase ownership shape. The optional feature-reader rehearsal is fixture-only and does not activate the mobile integration.

The scoped race assertions observe PostgreSQL lock waits, not sleep-only assumptions: a parent-holder removes membership while the reader is blocked; after commit the reader denies all five private resource pages without final projection. Reader-first completion holds the parent until its same-client page finishes. Catalog drift assertions use a checked-out client so all rollback-only changes are visible to their own check.

The audit drill uses actual PostgreSQL rows with a deterministic SQL-side fixture clock and verifies 100/100/5 chunks at `.123789Z`: no gap, duplicate or post-as-of inclusion. This does not claim provider/native-device or production timing proof.

## Four requested edge cases

All original reproductions were rerun before and after on isolated snapshots. Audit as-of changed from `.123Z` to exact `.123789Z`, so its Phase 1 regression passes. The saved-readiness presentation defect, saved-whitespace row-hiding defect and compact-navigation focus assertion still reproduce. Those are intentionally deferred Phase 2/3 issues, not failed Phase 0/1 implementation claims or clean-test evidence. Details are in `edge-case-results.md`.

## Prepared migration and approval boundary

The regenerated security bundle is one outer transaction. Order: retained-runtime preflight → `0001` → existing grants → parity grants → `0002` → `0003` → `0005` → `0006`. Optional handoff `0004` and the separate feature reader remain outside this bundle.

Exact prepared bundle SHA-256: `fbbe5b7053fa064b1c96a74dc81869e629044f171ab746649ea971fafed435d6`. The manifest records each source hash. Any older bundle approval does not authorize this changed SQL. The application does not auto-migrate or expose an owner-provisioning HTTP endpoint.

Deployment configuration remains unchanged. `/api/ready` is coarse configured connectivity, not full schema/security/account attestation. Production installation, real configured account/provider/MFA proof, hosting readiness routing, optional feature activation and publication remain separately gated.

## Remaining phases

`docs/phase2-phase3-detailed-backlog.md` carries all five Phase 2 and five Phase 3 items with implementation, effort, dependencies and full acceptance criteria. Phase 2/3 source work was not performed here.

## Source saved

The verified implementation is pushed to `mattwms76/Circles-Admin`, commit `01142263b13c9494ce964b8b7b9b3106c2d61b37`. The follow-up documentation/save-checklist commit does not change application source or SQL. This is a GitHub source-save result, not deployment or production activation.
