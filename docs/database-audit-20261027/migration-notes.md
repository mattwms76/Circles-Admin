# Circles database migration drafts — prepared only

**Status: generated and locally rehearsed; these three files were not executed.** Later live migrations covered related search-path, policy, and child-index outcomes under different names. The admin source contract is now 74 indexes, so draft 002 is not a pending readiness exception. Do not run these drafts. The notes below describe the drafts as prepared. They are not registered app/ORM migration numbers.

## Files and intended changes

| File                                 | Scope                                                                                                                                | Execution mode                                                                                                                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `001_admin_trigger_search_paths.sql` | Fix only the local `search_path` of `circles_admin.touch_updated_at()` and `circles_admin.reject_audit_mutation()` to `pg_catalog`   | One bounded transaction; exact owner/body/type/security/trigger preflight and preservation postcheck; guarded replay                                                |
| `002_high_priority_fk_indexes.sql`   | Add full nonunique btree child indexes on messages.authorId, comments.authorId, reports.reporterId and moderationCases.subjectUserId | Separate top-level autocommit commands; guarded preflight, concurrent builds and metadata postcheck; deliberately rejects existing names/coverage                   |
| `003_consolidate_duplicate_rls.sql`  | Retire exactly ten older source-read duplicates plus two duplicate audit policies while keeping the reviewed canonical survivors     | One bounded transaction; stable-order exclusive table locks; exact predicates/roles/kind/command and complete protected-catalog before/after checks; guarded replay |

The approved installed baseline remains byte-identical at SHA-256:

`db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`

Do not edit, regenerate or rerun that installer to implement these drafts. Final artifact SHA-256 values and exact byte sizes are in `migration-manifest.json`. These drafts were prepared against clean source baseline `9535ce20ae3be6df79138bd480adc3d5b1763b6f`. The SQL is saved under `integration/prepared-maintenance-20261027/`, outside registered/auto-run migration directories. Raw query receipts and failed-attempt logs remain private.

## Required gates before production approval/application

1. **PostgreSQL 17 rehearsal:** actual execution here used PostgreSQL **16.15**. The earlier production audit reported 17.11. Version-specific isolated execution of the final files on 17 remains outstanding; no live-version or real-account proof is claimed.
2. **Index-contract coordination (draft-time):** the captured contract then had **70 indexes**. Draft 002 produces **74**. At that time the readiness checker rejected the four additions as unexpected indexes. The current source contract includes those four indexes. Do not apply this draft on top of the live indexes.
3. **Explicit payload approval:** review the exact final hashes, selected files, impact, lock budget, target project, execution method and recovery plan. Re-confirm current catalog guards and object ownership using authorized read-only metadata. Generation/local testing is not installation authorization.
4. **Controlled owner session:** 001 requires `current_user = postgres`; 002 requires actual schema/table ownership; 003 accepts the defined owner authority/superuser case. Never supply the admin runtime or client credentials for these migrations.
5. **Deployment sequencing:** keep older grants/installer paths from reintroducing retired names. Record approved successor expectations rather than rewriting historical 69-addition/96-policy installation receipts.

## Concurrent index execution matters

Draft 002 is **not suitable for a transactional ORM runner, Supabase `apply_migration`, or a whole-file multi-statement query string**. `CREATE INDEX CONCURRENTLY` must be a top-level command outside a transaction. Its two SET statements, preflight DO block, each individual concurrent CREATE and optional postcheck must run as separate commands in one autocommit session. A properly configured `psql -X -v ON_ERROR_STOP=1 -f` stream follows this statement-by-statement model; do not use psql `--single-transaction` or collapse the file into one `-c` string.

A partial success across four tables is possible. The five-second lock timeout and ten-minute per-statement timeout can terminate a build. A failed concurrent build can leave an invalid index. Do not blindly rerun the file, use IF NOT EXISTS, auto-drop an object, or restart a service. Inspect each named index's exact definition/validity/readiness and prepare a reviewed recovery/preflight for the remaining work. Reset session timeouts after completion. Exclude concurrent owner DDL during the approved maintenance procedure.

The other five FK advisor candidates were deliberately deferred: entity_state.updated_by, report_reviews.reviewer_operator_id, singleton settings.updated_by, circles.pinnedPostId and private.store_transactions.user_id. No extra index, FK validation or private-schema change is included.

## Policy and function preservation

Draft 003 keeps the ten `circles_admin_parity_read_*` SELECT policies and the canonical `circles_admin_runtime_audit_select` / `circles_admin_runtime_audit_insert` pair. The audit INSERT retains its exact existing active-operator/declared-role EXISTS check; it is not a replacement for HTTP session/current-actor binding.

Separate native-executor policies, restrictive client denial, lock-only protection, ACLs, owners, FORCE RLS and immutable-audit behavior remain unchanged. The expected proposed counts are source policies **96 → 86** and admin policies **28 → 26**; these are fixture/successor expectations, not a report that production has changed.

Draft 001 fixes configuration only and retains both invoker function bodies, execution ACLs, owner, result/language, other function settings and enabled trigger wiring. The exact-body guard fails on drift. No permissive policy is added to private identity/session binding tables.

## Actual validation evidence

The final exact SQL files passed **39 executed checks** in a fresh disposable PostgreSQL 16.15 cluster with no TCP listener, only synthetic schema/auth/operator fixtures and stripped provider/database/signing environment. The cluster was stopped and removed successfully.

Checks cover helper security-mode rejection and replay, timestamp behavior for owner and runtime callers, candidate/canonical policy drift and quoted-literal protection, exact twelve-policy retirement and replay, active/inactive/mismatched/nonexistent operator audit insert behavior, runtime and owner immutable-audit mutation denial, private message denial, source-role write denial, wrong-definition index collision, no partial builds after failed preflight, four valid/ready concurrent indexes and unchanged policy/ACL/RLS metadata.

The independent existing native/runtime catalog checker reports no boundary issues. The existing readiness checker reports exactly the four planned unexpected indexes and therefore remains not-ready, as intended until contract coordination. This is a documented gate, not a claimed clean operational parity pass.

The final independent read-only review found no SQL source-level safety blocker for prepared artifacts; it retained the index-contract deployment block. Its skill-completeness question is resolved by the separately delivered updated `supabase-readonly-audit` skill. The review saw the earlier 36-check pass; the final runner added three focused checks and recorded 39.

Failed draft/tooling attempts were retained privately and corrected before final verification. Diagnostic-specific negative checks prevent syntax failures from being mislabeled guard successes. There was no production connection, real HTTP/session/provider validation, native device test, performance benchmark, source commit/push or deployment.

See the committed `rehearsal-results.json` and `migration-manifest.json` for machine-readable results. Raw fixture catalog snapshots remain private. The reusable skill has also been extended with the explicit preparation-only branch and concurrent-index/rehearsal pitfalls; its validation and 26 offline regression tests passed.

## Recovery and scope limits

001 and 003 are transactional and roll back if a guarded step fails. Their successful replays are accepted only when exact survivors/configuration still match. 002 intentionally is not all-or-nothing or replayable after partial success.

No automatic DOWN migration is supplied. Reverting search-path hardening or reconstructing removed policies needs a separately reviewed exact successor/rollback; do not rerun the broad original installation as recovery. Never remove an index without verifying ownership, dependencies and exact shape and obtaining approval for the chosen recovery operation.
