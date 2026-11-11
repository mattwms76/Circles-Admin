# Database/app parity remediation — 11 November 2026

**Both explicitly approved SQL migrations are installed on Circles `vvclcsqletcxzoaayqzq`.** Fresh live-catalog replay through the final backend source at **16:35 UTC** reports `ready=true`, `sourceWritesReady=true`, and **zero parity issues**. The current reviewed contract is **27 tables, 185 columns, 97 constraints, 79 valid/ready indexes and eight enums**. This is database-to-source metadata proof, not a published-backend, real-account, provider or native-device certification. [1]

## Applied migrations and exact hashes

Approval was received at **16:17:20 UTC**, explicitly including the brief blocking index-cleanup window. Fresh preflight verified 12 native fingerprints, 213 privilege records, eight triggers, the postgres principal and the four canonical/duplicate physical pairs. Only the approved bytes were executed through Supabase `apply_migration`; there was one attempt for each and both returned success. [2]

| Migration                                           | Registered version | Exact SQL SHA-256                                                  |
| --------------------------------------------------- | ------------------ | ------------------------------------------------------------------ |
| `circles_admin_native_application_binding_20261111` | `20261111162338`   | `93b32b66c2e8e2c873018fefcbc185b96b730d3f9792a7b8648109ead2e383be` |
| `circles_app_duplicate_fk_indexes_20261111`         | `20261111162524`   | `2ab04797521dd353c52a93dee9ca1bdf5c695191904f3464916e8eca2e82a5a5` |

The [native SQL](/home/ubuntu/remediation/circles-database-parity-20261111/native/native-app-binding.sql) and [index SQL](/home/ubuntu/remediation/circles-database-parity-20261111/audit/duplicate-index-cleanup.sql) retain their original preparation comments so their reviewed byte hashes do not change. **Do not rerun them as an installation check.** Their successful-install/replay guards refuse a changed or already-upgraded baseline. Installation state comes from the actual registered receipts and recaptured catalog, not those historical comments.

## Native binding repair

Eleven legacy interfaces now require the backend's server-derived application ID and bind it to the durable session. The unchanged `native_append_audit` was not recreated. The transaction verified PostgreSQL 17, exact legacy bodies/configuration/owners/ACLs, sealed role edges, protected privileges and triggers. Both metadata preservation boundaries refuse inventory overflow and order bounded captures deterministically.

Post-install verification proves that exactly the eleven approved native-function records changed. `native_append_audit`, every other admin-function record, all 213 privilege records, all eight triggers and all indexes were unchanged by native installation. FORCE RLS, session/history metadata, current actor/resource checks and immutable-audit protections remain intact. No application or account rows were used for production testing. [3]

## Four exact index retirements

Only these duplicates were removed; their canonical FK indexes remain:

- `circles_app_comments_author_id_fk_idx` — retained `comments_author_idx`.
- `circles_app_messages_author_id_fk_idx` — retained `messages_author_idx`.
- `circles_app_moderation_cases_subject_user_id_fk_idx` — retained `moderation_cases_subject_user_idx`.
- `circles_app_reports_reporter_id_fk_idx` — retained `reports_reporter_idx`.

The approved ordinary transactional `DROP INDEX RESTRICT` used deterministic ACCESS EXCLUSIVE locks NOWAIT, a one-second lock timeout and 15-second statement timeout. Recapture proves exactly **83 → 79** application indexes, no added index, and no changed attribute on any survivor. All **42 constraint-backed indexes**, including the composite same-circle pin key, remain. Every other nonvolatile catalog probe, all eight triggers and all function records were unchanged by cleanup. There was no application-data DML. No performance speedup is claimed. [4]

The backend expectation was updated only after successful installation. Actual 79-index/new-native metadata now passes; each retired index is explicitly rejected if reintroduced in a future drift regression. The original pre-cleanup and pre-native observations remain separate historical fixtures.

## Schema and verifier corrections

The reviewed contract preserves 22 FORCE-RLS additions, 11 validated constraints, two same-circle pin constraints and the five surviving reviewed additions beyond the original 74-index capture. The historical rules fingerprint discrepancy was resolved with PostgreSQL-native rendering: all 11 immutable historical constraint pins match. Original installed SQL and old migration history were not rewritten. [5]

A separate inbox migration installed at 15:29 (`20261111152959`, `circles_inbox_snapshot_and_health_20261111`) added private `inboxCreatedXid` bigint creation stamps to conversations/messages. The verifier initially caught both unknown columns. Exact source review then established their non-null/default declarations, owner-only ACL and fixed `pg_catalog` invoker trigger: insert stamps creation and update preserves it. These reviewed fields and both bindings are retained without adding any admin data projection. Installed catalog provenance does not certify a current mobile GitHub release. [6]

The verifier now requires strict true index validity/readiness and preserves SQL whitespace/escapes/casts inside quoted strings, identifiers and dollar bodies. Only narrow outside-quote formatter differences are normalized. Stale count/validation assertions and the impossible cross-circle-pin fixture were corrected without weakening constraints. The local runner fails cleanly on missing prerequisites, manifest mismatch, cleanup failure or selected-core source instability.

## Verification

The installed-contract source passes **599 Vitest tests across 61 files**, including six new post-cleanup regressions. Source/test/script TypeScript checks and formatting pass. The final integrated Python, release-policy, production build, isolated runtime smoke and diff receipts are recorded separately. [7]

Real disposable **PostgreSQL 17.11** rehearsals pass **21 native groups** and **12 cleanup groups**. Native coverage retains all eight mutation types, wrong-app/revocation/resource denial, replay, both overflow paths, complete rollback, audit/private sealing and both-table creation stamps. The included subprocess verifies four actual session-app RLS checks. The 79-index fixture begins legacy-native unready and reaches both readiness flags true with no issues after the unchanged approved native SQL. Pools close, clean shutdown succeeds and the cluster is removed. These are synthetic isolated tests, not production account activity. [8]

Dependencies/lockfile, source Git history, operators, feature flags and Auth/provider settings were not changed. No backend was pushed or deployed. The new Supabase migration receipts are expected housekeeping metadata from the two approved DDL actions. Existing settings overwrite/high-load race protections and protected mobile projections remain covered by the full suite.

## Remaining non-parity items

Refreshed advisors report **no health findings and no duplicate-index warnings**. There are **69 unused-index INFO entries**, retained rather than indiscriminately deleted. They are observations, not proven workload defects. [9]

One security warning remains: **[leaked-password protection is disabled](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)**. Supabase documents Pro-or-higher availability and an Owner/Administrator Auth Settings action; entitlement is unverified. SQL approval did not authorize a provider change or paid-plan purchase. Enable and verify it separately if entitled. Previously exposed owner credentials/access tokens should be rotated or revoked through authorized secret management; no exposed owner credential was configured as an app runtime login.

Publishing the compatible application-ID-passing backend and real-session/native acceptance remain separate release gates. Database parity is verified against this final source, not against an uninspected running mobile/backend deployment.

## References

[1]: /home/ubuntu/remediation/circles-database-parity-20261111/installation/final-backend-parity-status.json "Final live metadata replay"
[2]: /home/ubuntu/remediation/circles-database-parity-20261111/installation/approved-migration-receipts.json "Both registered production receipts"
[3]: /home/ubuntu/remediation/circles-database-parity-20261111/installation/post-native-preservation-summary.json "Native delta and protected invariants"
[4]: /home/ubuntu/remediation/circles-database-parity-20261111/installation/post-cleanup-preservation-summary.json "Exact four-index delta"
[5]: /home/ubuntu/remediation/circles-database-parity-20261111/audit/provenance-data.json "PostgreSQL-native constraint fingerprints"
[6]: /home/ubuntu/remediation/circles-database-parity-20261111/audit/inbox-source-data.json "Reviewed installed inbox source"
[7]: /home/ubuntu/remediation/circles-database-parity-20261111/installation/final-source-checks.tsv "Final integrated source receipts"
[8]: /home/ubuntu/remediation/circles-database-parity-20261111/installation/source-alignment/report.md "Installed-contract regressions and PG17 rehearsal"
[9]: /home/ubuntu/remediation/circles-database-parity-20261111/installation/advisor-summary.json "Refreshed advisor findings"
