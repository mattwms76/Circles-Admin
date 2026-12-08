**Author:** Grok.

# App / admin / database parity verification — 27 October 2026

> **Installation update (09:03 UTC, 27 October):** the owner-approved exact base admin SQL bundle is now installed, with eight FORCE-RLS tables and zero live catalog native/runtime issues. Earlier source-only/uninstalled statements below describe the pre-install proof stage. See [the production receipt and intentional RLS deltas](approved-admin-installation-20261027.md).
>
> **Later the same day:** four child foreign-key indexes, `circles_admin.review_handoffs`, and `circles_admin.read_mobile_feature_settings()` are installed. `circles_identity.provider_links` and a runtime password were already present. No operator, MFA session, deployment secret, or `reportThreshold` enforcement was created. The current app pin is `db15a9a3531ce3d7c126085b838f9d8607e4ae5c` (85 capabilities, 70 modules, 74 indexes). The 09:03 note is that morning's install receipt.

## Verified result

All reviewed source mappings and current selected-schema catalog checks pass. The admin semantic/privacy repairs are implemented and the complete credential-stripped verifier exits 0. **Live operational 100% parity is not certified**: no production admin installation, runtime credential, operator account, provider enrollment, app opt-in or deployment was activated.

App target: GitHub `8b0197e56c5457e8853559d2f23f689da270c540`, code baseline `85a84a8`, tree `bd022414b4f2e904ae7664c3f9fb49cd92960587`. Admin baseline: `2018355`. The app checkout remained read-only and unchanged throughout this task.

## Executed source checks

| Check                              | Actual result                                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Pinned AST manifest verification   | Pass: 84 unique capabilities, 70 composed tRPC procedures, 14 HTTP routes, 66 production modules and 15 source SQL files |
| Reviewed mappings                  | Pass: 84/84 capabilities, 27/27 source tables and 8/8 approved native actions accounted for                              |
| Full unit/DOM/rendering/HTTP suite | **332 tests passed in 45 files**                                                                                         |
| TypeScript                         | Pass                                                                                                                     |
| Production build                   | Pass                                                                                                                     |
| Patch whitespace                   | Pass                                                                                                                     |
| Affected-file formatting           | Checked separately before source saving; unchanged historical formatting backlog is not silently declared fixed          |
| Combined PostgreSQL fixture        | **79 executed PASS lines**, all synthetic local rows                                                                     |
| Standalone runtime-boundary drill  | **12 actual PostgreSQL assertions passed**                                                                               |
| Standalone executor sealing        | Exit 0: clean, dirty-role rollback and callable/privilege drift checks                                                   |

The final verifier command was:

```bash
python3 scripts/verify-app-parity.py \
  --app /home/ubuntu/audits/circles-full-parity-2026-10-27/app \
  --output /home/ubuntu/audits/circles-full-parity-2026-10-27/checks/delivery
```

Its logs/results are in that private audit directory. The verifier removes deployment database/provider/signing credentials from child environments; PostgreSQL binds only a fresh temporary Unix socket, uses synthetic fixtures under a non-superuser installer with the verified Supabase capability shape, then stops and removes the cluster. SQL source is rehearsed, not installed into Supabase.

The 79 combined checks include 12 control-plane, 16 native-source, 11 Auth/RLS, 16 scoped-read, 4 app-bound session, 3 separately prepared reader, 10 advisory-handoff, 6 export/session checks and the standalone audit-as-of assertion in that combined run. These counts are not 79 app capabilities or real-provider/device outcomes.

## Current database contract comparison

Supabase project `vvclcsqletcxzoaayqzq` was queried for bounded metadata only on 27 October. There were **zero missing, added or changed definitions** in either comparison:

- 27 source tables and 183 column definitions, including type/bounds/null/default/identity;
- 8 ordered enums;
- 95 exact constraint definitions;
- 70 exact index definitions;
- 27 RLS enabled/forced flag pairs;
- 27 RLS policy command/role/permissiveness/USING/WITH CHECK definitions.

The last five groups are 227 of 227 matching definitions. Source runtime role and client-denial expectations remain distinct from the still-uninstalled administrator roles. `docs/database-column-comparison.json` and `docs/database-contract-comparison.json` contain the compact result evidence, not user records. Source `NOT VALID` checks were preserved and are not misrepresented as historical-row audits.

## Narrow reviewer corrections and regression proof

The original independent integration review is retained in the private audit directory. Its final findings were corrected without widening source authority:

1. **Minimum normalized handle transport.** App-valid `@a` persists canonical `a`, but the native raw-handle defense still requires 2–48 units. The API transports the valid raw representation while idempotency/data remain canonical. Parser-to-native PostgreSQL verification proves the minimum handle, UTF-16 emoji boundaries and rejected raw invalid values.
2. **Retired report helper/grants.** The exact obsolete `native_report_review_allowed(uuid,text,text,integer)` is dropped before sealed callable preflight, without CASCADE. Its runtime EXECUTE, executor reporter SELECT and unused native report policy are absent. A harmless schema-owner-owned legacy function is seeded before the final atomic fixture installation; the native check proves its cleanup and no retained reporter-column permission. Unexpected dependency/ownership conflicts must fail atomically, not trigger privilege broadening or arbitrary DROP.
3. **Direct circle Home normalization.** The existing direct native routine applies ECMAScript trim to welcome/rule text. Direct local SQL verifies Unicode whitespace, blank-rule denial, normalized ASCII duplicate denial, source limits and audit/authority preservation.

Existing tests additionally prove source-free live snapshot/analytics, 410 report-overlay retirement before auth/database/write, protected SELECT-drift rejection, scoped foreign-pin suppression, optional blank moderation notes with immutable retries, missing/replacement-lease force-end safety and canonical saved-query/lifecycle behavior. No new native-executor helper is added to work around text semantics.

## Remaining gates

The checked production catalog still has no `circles_admin` installation/runtime/native executor, ordinary `circles_identity` mapping or optional feature reader. The admin environment has no live database credential. Current local liveness is 200, readiness is 503 (`ready:false`), and missing-auth source requests fail closed.

The revised SQL bundle is prepared and supersedes older approval hashes. It still needs exact-payload approval before production installation. First-owner provisioning, runtime credential configuration, separately prepared handoff/ordinary-email/feature-reader installation, app deployment opt-ins and real account/session/provider/resource checks remain separate. No real password, provider account, MFA enrollment, WebRTC/native device, live migration/grant/row or publication was tested or changed.

Static source coverage is complete; operational parity must be established through those explicit gates, not inferred from green tests or a coverage percentage. Unrelated Phase 2/3 roadmap items remain tracked rather than silently declared completed.

### Source-version freshness gate

A newer app candidate was reported at 08:56 UTC as unsaved and still awaiting full tests/interleavings. The 332-test admin result and catalog checks above are against the latest **accepted** `8b0197e` target, not that WIP candidate. No candidate hash is guessed. Accepted future app modules require manifest re-pin plus relevant cross-contract verification; this gate remains open independently of production installation approval.

## Saved accepted-target implementation

Implementation commit [`ff85236289a3645b4aa00061444553eff7784eae`](https://github.com/mattwms76/Circles-Admin/commit/ff85236289a3645b4aa00061444553eff7784eae) was pushed to the existing standalone `Circles-Admin/main`. Saving source did not publish or install SQL. The prepared bundle SHA256 is `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`; older approval payloads do not authorize it.
