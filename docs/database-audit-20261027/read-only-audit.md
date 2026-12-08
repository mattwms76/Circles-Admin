**Author:** Grok.

# Circles database — read-only audit

**Date:** 27 October 2026, observations approximately 09:48–09:53 UTC

**Project:** Circles (`vvclcsqletcxzoaayqzq`), eu-west-1

**Observed database:** PostgreSQL 17.11; project status `ACTIVE_HEALTHY`

**Admin source:** `9535ce20ae3be6df79138bd480adc3d5b1763b6f`

## Executive result

The selected `circles_app` contract and installed administrator security boundary passed the fresh metadata comparisons. No emergency deletion, table drop, role repair or broad database “clean” is justified by these results.

The useful follow-up work is narrow hardening, workload-led index review and a separately scoped historical-data/retention assessment. Two administrator trigger helpers lack a fixed function-level search path; nine foreign keys have no covering index according to the advisor; eleven source constraints remain `NOT VALID`. These are recommendations to review, **not database changes performed by this audit**.

**No application/account content was selected, no rows were deleted or updated, and no schema, policies, roles, grants, provider settings, credentials, accounts, runtime opt-ins, services or deployments were changed.** The report and findings are now saved in the administrator repository; raw catalog envelopes and private statistics remain outside it.

## Scope and evidence

The audit used the Supabase project list, security/performance advisors, and 24 bounded SQL metadata checks in explicit `BEGIN READ ONLY` transactions. The core collection comprises 21 queries, including nine existing native/runtime capability probes; three additional queries checked private binding ACLs, actual trigger wiring and constraint display compatibility. Advisor observations were obtained at approximately 09:48 and saved again at 09:50 for the evidence package.

Queries read `pg_catalog`, `information_schema` and PostgreSQL statistics only. Table row numbers below are statistics estimates, not application-table counts. No native operation or administrator account/session flow was invoked.

The exact comparisons use the committed schema snapshot and the approved installed SQL bundle, SHA-256:

`db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`

Constraint definitions were compared with the snapshot's matching pretty-print mode. PostgreSQL enum-array serialization was normalized before comparison. These representation differences were not mislabeled as schema drift. The installed SQL file was not edited or rerun.

## Verified current contract

| Check                                  | Current result        | Assessment                                                                              |
| -------------------------------------- | --------------------- | --------------------------------------------------------------------------------------- |
| Selected source tables                 | 27                    | Exact table/RLS inventory preserved                                                     |
| Source columns                         | 183                   | No added, missing or changed type/null/default/identity fields                          |
| Source constraints                     | 95                    | Exact names, kinds, validation flags and definitions match                              |
| Source indexes                         | 70                    | Exact names, uniqueness, constraint backing and definitions match; none invalid/unready |
| Source enums                           | 8                     | Exact ordered values match                                                              |
| Message authorization trigger/function | 1 pair                | Exact captured definitions match                                                        |
| Ordinary app-runtime table grants      | 103 entries           | Exact captured table/privilege/grantability inventory matches                           |
| Original app-runtime source policies   | 27                    | Preserved                                                                               |
| Approved source-policy additions       | 69                    | Exact approved names, roles, commands and expressions match                             |
| Total source policies                  | 96                    | 27 original + 69 approved; not unexplained drift                                        |
| Private administrator tables           | 8                     | All have ENABLE and FORCE RLS                                                           |
| Native/runtime catalog classifier      | 9 probes; zero issues | Installed bounded authority passes the existing codebase checker                        |

The 69 additions comprise 27 restrictive `anon`/`authenticated` denial policies, 28 restricted-admin SELECT policies, 13 sealed-executor permissive policies and one restrictive user lock-only policy. Policy presence does not override narrow ACLs or server actor/resource checks.

This is **catalog-level evidence**, not proof of real provider authentication, owner/MFA enrollment, actual app-bound sessions, native devices or live operational 100% parity. It also does not establish that historical rows satisfy `NOT VALID` constraints.

## Project-wide non-system inventory

| Schema            | Tables | Interpretation                                                                        |
| ----------------- | -----: | ------------------------------------------------------------------------------------- |
| `circles_app`     |     27 | Selected mobile-app model                                                             |
| `circles_admin`   |      8 | Separate private administrator control plane                                          |
| `circles_auth`    |      1 | Separate app authentication-support object                                            |
| `circles_ops`     |      1 | Operational-support object                                                            |
| `circles_publish` |      1 | Additional publish-receipt object outside the frozen 27-table model                   |
| `private`         |      5 | Other private support tables; ownership/consumers need separate review before removal |
| `public`          |     54 | Parallel/public model; not proven unused by this audit                                |
| **Total**         | **97** | Every inspected table has RLS enabled                                                 |

This inventory excludes Supabase-managed schemas such as `auth` and `storage`; the advisors may inspect their own broader project scope. Existence of parallel models or similarly named tables is **not evidence that they are disposable**. The additional publish-receipt object is reported as observed metadata, not labeled an unauthorized change or silently folded into the accepted app manifest.

The optional `circles_identity.provider_links` and `circles_admin.review_handoffs` objects were not found. No ordinary identity installation or optional integration was inferred or performed.

## Prioritized findings

### DB-01 — Fix search-path hygiene on two invoker trigger helpers

**Priority:** first hardening candidate; low observed exploitability, not a confirmed privilege escalation.

**Advisor:** 2 WARN notices.

Affected signatures:

- `circles_admin.touch_updated_at()`
- `circles_admin.reject_audit_mutation()`

Fresh metadata confirms both are `SECURITY INVOKER`, owned by `postgres`, with no function-local `search_path`. Their bodies match the reviewed source. The first calls unqualified `now()`; the second only raises an exception and has no object lookup. API roles and the administrator runtime cannot execute either directly.

The actual installed triggers are enabled:

- `circles_admin_operators_touch`: row-level BEFORE UPDATE on `operators`.
- `circles_admin_audit_immutable`: statement-level BEFORE DELETE/UPDATE/TRUNCATE on `audit`.

Both app/admin runtime roles lack CREATE on the inspected `public`, `private`, `circles_app` and `circles_admin` schemas. Combined with their sealed role paths and denied direct helper EXECUTE, this narrows the current exposure. It does not justify ignoring the hygiene warning indefinitely.

**Recommended follow-up:** a new, separately approved additive migration setting the function-local path to `pg_catalog` on exactly these two signatures. Preserve bodies, SECURITY INVOKER, owners, ACLs and trigger wiring. Do not rewrite applied migrations or regenerate/rerun the approved installation bundle.

[Supabase search-path guidance](https://supabase.com/docs/guides/database/database-linter?lint=0011_function_search_path_mutable)

### DB-02 — Review missing foreign-key indexes against workload

**Priority:** performance review; no measured latency incident established.

**Advisor:** 9 INFO notices.

| Table                          | Foreign key                                |
| ------------------------------ | ------------------------------------------ |
| `circles_admin.entity_state`   | `entity_state_updated_by_fkey`             |
| `circles_admin.report_reviews` | `report_reviews_reviewer_operator_id_fkey` |
| `circles_admin.settings`       | `settings_updated_by_fkey`                 |
| `circles_app.circles`          | `circles_home_pinned_post_id_fkey`         |
| `circles_app.comments`         | `comments_authorId_fkey`                   |
| `circles_app.messages`         | `messages_authorId_fkey`                   |
| `circles_app.moderationCases`  | `moderationCases_subjectUserId_fkey`       |
| `circles_app.reports`          | `reports_reporterId_fkey`                  |
| `private.store_transactions`   | `store_transactions_user_id_fkey`          |

An index can help parent deletion/update checks and joins, but the advisor is not a mandate to add nine indexes blindly. The singleton settings table and retained-record tables may not warrant one at current scale. Indexes add storage and write cost; existing composite indexes and actual access patterns must be checked.

**Recommended follow-up:** select workload-justified candidates, review exact column order/index coverage, and rehearse a bounded additive migration. Any change to the 70-index app contract must be coordinated with the separate app task and its metadata/backup expectations. No index was created.

[Supabase foreign-key index guidance](https://supabase.com/docs/guides/database/database-linter?lint=0001_unindexed_foreign_keys)

### DB-03 — Historical compliance remains unverified for eleven constraints

**Priority:** scoped integrity follow-up, not an assertion that records are invalid.

The following source constraints are `NOT VALID`, exactly as in the approved baseline:

| Table           | Constraint                                   |
| --------------- | -------------------------------------------- |
| `circles`       | `circles_home_pinned_post_id_fkey`           |
| `circles`       | `circles_home_pinned_post_id_positive_check` |
| `circles`       | `circles_home_rules_check`                   |
| `circles`       | `circles_home_welcome_message_check`         |
| `conversations` | `conversations_kind_target_check`            |
| `follows`       | `follows_not_self_check`                     |
| `messages`      | `messages_client_message_id_check`           |
| `messages`      | `messages_content_check`                     |
| `profiles`      | `profiles_onboarding_completion_check`       |
| `profiles`      | `profiles_onboarding_interests_check`        |
| `profiles`      | `profiles_onboarding_step_check`             |

These constraints enforce relevant future writes but do not certify the preexisting population. This metadata-only audit did not inspect those rows.

**Recommended follow-up:** separately scope aggregate-only violation checks with appropriate resource/privacy protections, then establish a reviewed repair/validation plan if needed. Do not auto-delete nonconforming records or execute `VALIDATE CONSTRAINT` as part of this audit.

### DB-04 — Multiple permissive policies are an optimization candidate, not drift

**Priority:** optional policy simplification after security rehearsal.

**Advisor:** 12 WARN combinations.

The notices cover two runtime actions on `circles_admin.audit` and overlapping admin SELECT policies on ten source tables. These policies are part of the approved installed bundle; all 69 source additions match their approved semantics. They are not evidence of new anonymous access or unapproved global moderation.

**Recommended follow-up:** if performance merits it, consolidate only after proving effective policy equivalence for every command/role and retaining the restrictive client-denial and lock-only policies. Do not remove a policy merely because it has a similar name. Immutable audit access and append predicates must survive unchanged.

[Supabase multiple-policy guidance](https://supabase.com/docs/guides/database/database-linter?lint=0006_multiple_permissive_policies)

### DB-05 — Do not automatically remove 98 “unused” indexes

**Priority:** observe before pruning.

**Advisor:** 98 INFO notices across the project.

The audit considered the statistics-reset/workload window. Its exact reset timestamp remains in private evidence. A zero scan count during a short observation window does not prove an index is unnecessary: indexes can support infrequent paths, parent-key deletion checks, forthcoming traffic or workload phases not yet observed. Recently installed admin indexes are especially poor deletion candidates.

All 70 source indexes are valid and ready, and their definitions match the accepted contract. Removing them solely to clear an advisor would break that contract without evidence of benefit.

**Recommended follow-up:** observe a representative workload and retention window, inspect exact dependencies and index overlap, and prune only with an approved per-index rationale and rollback/restore plan. No index was dropped.

[Supabase unused-index guidance](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index)

### DB-06 — Publish receipts have no primary key, but do have uniqueness

**Priority:** compatibility/design review with the owning app workflow.

**Advisor:** 1 INFO notice on `circles_publish.postPublishReceipts`.

Fresh constraint metadata shows a validated `UNIQUE ("actorId", "operationId")`, validated foreign keys to source users/posts, and validated operation-ID/payload-hash checks. Therefore “no primary key” must not be reported as “no uniqueness” or proof that publish idempotency is broken. Nullability, application usage and downstream replication/ORM requirements are not fully assessed here.

**Recommended follow-up:** determine whether a formal primary key is required, preserve the existing actor/operation contract, and coordinate any additive change with its owner. Do not add a synthetic key or remove the receipt table without that review.

[Supabase primary-key guidance](https://supabase.com/docs/guides/database/database-linter?lint=0004_no_primary_key)

### DB-07 — No-policy RLS notices need interpretation, not permissive fixes

**Advisor:** 11 INFO notices.

For `circles_admin.auth_subjects` and `circles_admin.supabase_sessions`, this is **deliberate fail-closed architecture**:

- ENABLE and FORCE RLS are set; no caller policies exist.
- SELECT/INSERT/UPDATE/DELETE are denied to the six inspected API/app/admin runtime/native-executor roles.
- Runtime access is through the fixed, postgres-owned SECURITY DEFINER helpers `lookup_supabase_operator`, `bind_supabase_session` and `supabase_session_allowed`, each with the explicit `pg_catalog, circles_admin, auth` path.
- Trusted owner/BYPASSRLS access is distinct from ordinary runtime/API access.

**Do not add policies to these two tables to silence the advisor.** That would weaken the intended private mapping/session boundary.

The other nine notices concern five `private` tables and four public cleanup/delivery tables. Their service owners and consumers were not audited in depth. RLS with no applicable policy denies ordinary access; these notices alone do not establish a leak. Review service-role behavior and intended consumers before changing policy or schema.

[Supabase no-policy guidance](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)

### DB-08 — Retention/model cleanup requires a separately agreed scope

No table, row or schema was established as safe to delete. In particular:

- The 54 public and five private tables are not proven abandoned merely because the selected mobile model uses `circles_app`.
- Retained admin `entity_state`/`report_reviews` and immutable audit records are not disposable demo fixtures.
- Table statistics estimates cannot identify test accounts, duplicate identities or orphaned personal records.
- Session/media/history cleanup needs an approved retention policy, consumer/dependency mapping, backups and a dry-run selection plan.

## Suggested sequence — preparation only

1. **Hardening:** review the two-signature search-path migration first; preserve every security boundary.
2. **Targeted performance:** review the nine FK candidates and any genuinely costly policy overlap using representative workload evidence.
3. **Integrity/retention planning:** scope aggregate-only checks for the eleven unvalidated constraints and identify table consumers/retention ownership before proposing any cleanup.
4. **Only after separate approval:** rehearse the exact chosen changes in an isolated database, verify source/role/backup parity, and present the precise production payload for approval.

No follow-on implementation or production operation is authorized by this read-only audit.

## Evidence package

The public report summarizes exact comparison outcomes and advisor findings. Raw bounded query inputs/envelopes, database-size/tuple statistics, supplementary ACL/trigger observations and earlier failed attempts are retained privately. The approved SQL hash was preserved; saving these documentation/draft artifacts does not apply production SQL.

The result is a current metadata/security review and a cleanup recommendation list—not a certificate that every project object, historical row or real-account flow is correct.
