# Approved security SQL installation — 11 November 2026

## Result

The two additive security migrations were successfully applied to Circles project `vvclcsqletcxzoaayqzq` on PostgreSQL 17.11. The Home successor remains **pending**, exactly as authorized when an existing privileged migration path is unavailable. There was one attempt per approved file, no automatic retry, no role elevation and no changes to any approved SQL bytes.

| Approved payload         | Result                                                         | Migration version |
| ------------------------ | -------------------------------------------------------------- | ----------------- |
| Auth-intent v1           | Installed successfully                                         | `20261111183956`  |
| Unscoped-read authority  | Installed successfully                                         | `20261111184034`  |
| Native Home SHARE reader | Refused by unchanged privileged-installer guard; not installed | None              |

Approval was received at **18:35:54 UTC**. Auth was applied at 18:39:56 UTC, authority at 18:40:34 UTC, and Home's one guarded attempt at 18:41:55 UTC returned `P0001: Home read successor needs an already privileged installer; role grants will not be relaxed`. That exception occurs before Home DDL. Current catalog confirms the new Home helper is absent and the existing Home/write/native functions are byte-fingerprint identical to preflight. There is no Home migration receipt.

## Verified readiness

Fresh production metadata was replayed through source commit `61f71b239f1bbe54f89c59af82d725fc5fa1b990` using **21 exact bounded catalog probes**. The source working tree is clean and was not modified, pushed or deployed.

- Application schema parity: `ready = true`.
- Native write-interface readiness: `sourceWritesReady = true`.
- Parity findings: `issues = []`.
- Auth-intent metadata readiness: `true`.
- Unscoped-authority metadata readiness: `true`.
- Optional Home read metadata readiness: `false`; source safely omits unsafe/unavailable enrichment without disabling unrelated native write interfaces.

Auth health was verified using the equivalent exact approved metadata-only SELECT predicate and stored helper metadata, not by invoking a production security-definer routine. Authority and Home use the current source's exact signature/body/owner/search-path/ACL checkers offline. This is real live-catalog evidence, **not** proof of a deployed server, provider login, real-account authorization or production native action.

## Preservation and access boundaries

The sole observed catalog delta is the new `circles_auth_intent` namespace's one FORCE-RLS table, primary-key index and four sealed functions, plus the single `circles_admin.unscoped_read_allowed` function. Existing functions, relations, columns, policies, triggers, role attributes and membership edges are unchanged. Schema owner remains non-superuser with BYPASSRLS; no membership or privilege elevation was used.

The auth table has no policies and no raw runtime/API table grants. The runtime receives only the expressly approved schema usage and helper execution. Auth/authority helpers are owned by `postgres` with fixed search paths and their exact approved body fingerprints. The earlier native application-binding and duplicate-index cleanup SQL were not replayed or rewritten. The exact application parity contract remains intact, including its 79 reviewed indexes.

No production application/account rows, credentials, session/JWT values, audit payloads or customer records were read for testing. No real account or fixture row was created. No begin/claim/cancel/native function was invoked to simulate a production user. No provider/subscription/credential/account/feature-flag or runtime deployment action was performed.

## Refreshed advisors

The returned security notices are:

1. `rls_enabled_no_policy` — **INFO**, intentional for the policy-free FORCE-RLS auth-intent storage. Do not add permissive policies to clear this notice. [Supabase explanation](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy).
2. `auth_leaked_password_protection` — **WARN**, still outstanding. The previously verified organization is Free; this provider feature requires the documented Pro+ entitlement and an explicit subscription/enablement decision. No purchase or provider change was made. [Password-security guidance](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection).

The returned performance notice is one `unused_index` **INFO**. It is not authorization to remove an index; all existing reviewed relations/indexes were preserved. [Supabase explanation](https://supabase.com/docs/guides/database/database-linter?lint=0005_unused_index). The refreshed health advisor has no findings. Returned notice counts are observations of this invocation, not assertions that historical unused-index notices or their indexes disappeared.

## Remaining actions

Home requires a verified, already privileged migration principal for the unchanged approved payload; this task will not grant or escalate one. Once that path is supplied, inspect fresh native/helper fingerprints before a separately coordinated attempt—never blindly replay after drift.

The existing admin deployment/project, canonical HTTPS origin/ancestor and trusted proxy topology, protected dedicated restricted runtime credentials, existing authorized operator, real provider/MFA/session/logout/resource acceptance, coordinated exposed-credential rotation/revocation, hosted CI/container proof and approved publication remain open. Do not use the exposed database-owner credential as runtime configuration. Revoke the exposed Management PAT after a protected replacement and required checks are coordinated.

The reviewed source's 930-test/local-PG17/production-only-smoke evidence remains the source implementation milestone; no code changed during this database-only installation. A 200 liveness response or schema-ready boolean does not complete the unexecuted deployment/account gates.

## Exact approved hashes

- Auth: `8878a53e58f143241fca7793b5cd48e9bedff85d19dfe409b6a2aea9a14123e6`.
- Authority: `bdfd5e6635e67559730d5142b21022dbc63f789db29243d4ca6fcd0f91b0db26`.
- Home (pending): `f7e58ae4e13b608038c5099efa1366088e3b26c7b3164c74fefb2b4c95e8e4c2`.

The supporting installation receipt records the individual results, migration versions, protected catalog invariants, query completeness, current source SHA and proof boundaries. Original source-review artifacts are preserved rather than retroactively relabeled as deployed.
