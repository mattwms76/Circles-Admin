# Circles app / admin / database parity

## Current result

The separate administrator panel has a complete reviewed classification of the accepted app API and `circles_app` model, with confirmed source/permission mismatches repaired. It is now pinned to app GitHub **`f240f632d0ee9164296e2c811a5f13f26a8ed9cd`**, tree **`8415e3f2681a4c6ea326949233c6290d1d1c5050`**: 131 capabilities (113 tRPC, 18 HTTP) and 134 hashed modules, verified by `scripts/generate-app-parity-manifest.mjs --verify`. The previous pin was `db15a9a3531ce3d7c126085b838f9d8607e4ae5c`, which had been overtaken by 359 app commits.

That re-pin was not a formatting refresh. The capability scanner only resolved bare string literals and local constants, so it could not see a route registered as `app.post(EMAIL_AUTH_ROUTES.signIn, …)` or inside a `for (const [route, …] of […])` loop. It silently dropped eight live email-auth routes while reporting a clean inventory. The scanner now resolves imported `as const` route maps and loop-bound route arrays, and the manifest/test counts are derived from the inventory instead of hardcoded to `85`, so this class of drift fails loudly.

Four procedures were renamed to their bounded paged successors (`social.feed`→`feedPage`, `social.comments`→`commentsPage`, `social.members`→`membersPage`, `social.profiles`→`profilesPage`). The successor ids keep the previously reviewed dispositions. The 50 newly inventoried capabilities carry proposed classifications (personal safety, private messaging, stories, safety/admin and account lifecycle) that **still need owner review**; they are classified conservatively as protected consumer boundaries with explicit "No admin …" counterparts rather than claiming counterparts that do not exist.

The mobile schema contract is a separate pin, derived from app `390ac0f` migrations. It has since been extended to **0037**: `circles_app.circles.space varchar(8)`, `circles_space_check` and `circles_space_idx` are now part of `CURRENT_MOBILE_SCHEMA`, with the column metadata, constraint definition and index definition taken from a real PostgreSQL catalog rather than typed from the migration text. `current-schema-contract.test.ts` fails if a rollout predates the column, so a contract claiming the successor cannot silently ignore the circle band.

Still outstanding on this contract: tables added after 0037 (`userAgeRecords`, `devicePushTokens`, and the other post-0037 migrations) are not represented, and `scripts/generate-mobile-contract.py` requires a captured Supabase metadata snapshot that this checkout does not have. A fresh bounded capture followed by `compare-live-mobile-catalog.py` remains the way to close the rest.

The owner-approved exact admin SQL bundle was installed on 27 October as migration **`20261027090357`**. Eight private control-plane tables have forced RLS; the actual live catalog native/runtime validator returned zero issues. This replaces earlier pre-install status statements; see [the installation receipt and intended RLS extensions](approved-admin-installation-20261027.md).

The live `circles_app` catalog captured on 8 December 2026 is `APP_CATALOG_MOBILE_SCHEMA` (`app-catalog-20261208-v1`): 56 tables, 353 columns, including the later app tables and `users.operatorVerified` / `circles.paused`. `schemaForSourceColumns` selects it when any of those later tables is present. Older cohorts stay in place for databases that have not installed them. The comparison is exact for relations, columns, constraints, indexes, policies and enums.

**This is not operational 100% parity certification.** The runtime role now has a password. First-owner provisioning, MFA, a real admin session, and deployment checks remain open. `circles_identity.provider_links`, `circles_admin.review_handoffs`, and `circles_admin.read_mobile_feature_settings_v2()` are installed. Admin feature toggles stay rejected until a reviewed deployment receipt makes `readFeatureSettingsReadiness` ready. Setting `CIRCLES_ADMIN_FEATURE_SETTINGS_ENABLED` or `CIRCLES_ADMIN_ENFORCEMENT_READY` does not unlock those edits by itself, and the app reads the settings only when `CIRCLES_PLATFORM_SETTINGS_ENABLED=true`. `reportThreshold` writes call `circles_admin.native_assert_report_threshold_authority`. They still require step-up, exact source readiness, and an empty runtime boundary. Source acceptance, static coverage, local fixtures, SQL installation and operational validation are distinct.

The capability inventory is pinned to app `c075072b8423c308d66455da61b3944ec2929099` (156 capabilities). The 16 procedures added since `f96646e` have explicit dispositions. Circle events are readable inside an exact circle scope, RSVP totals omit member identities, and a post's media description is readable inside that post's scope. Message reactions, replies, conversation mutes, and comment client ids stay protected metadata.

`native_user_set_verification`, `native_circle_set_paused`, and `native_assert_report_threshold_authority` are installed. Execute is limited to `circles_admin_runtime` and the native executor. The app runtime cannot execute them and cannot write `users.operatorVerified` or `circles.paused`.

`circles_admin.operators` has no rows. `provision_initial_owner(uuid, text, text, text)` is executable only by the database owner. Operational parity stays blocked until the owner completes that function with their own Auth subject, a real authenticator (AAL2 TOTP), the admin origin, the runtime secret, and a revocable session. This checkout does not invent an operator.

## Complete source and database-contract coverage

| Contract                          | Coverage                                   | Meaning                                                                                                                           |
| --------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Composed app API/transports       | 85/85: 71 tRPC and 14 HTTP                 | Every ID has a reviewed native/projection/aggregate/protected/identity/operational classification                                 |
| Production module hashes          | 70/70 pinned at `db15a9a`                  | Actual server/shared/schema source hashes, not guessed WIP behavior                                                               |
| Committed source SQL              | 16/16 including publish receipts           | `0015_circles_publish_post_receipts.sql` is in the accepted app tree                                                              |
| Selected source tables            | 27/27 classified                           | Exact field/role/scope or protected/aggregate boundary                                                                            |
| Supported native operations       | 8/8                                        | Profile correction; Home/pin; membership approve/role/remove; exact-circle moderation; source-platform force-end                  |
| Current source fields             | 183/183 matched in catalog-only comparison | Type/bounds/null/default/identity contract                                                                                        |
| Enums, constraints, indexes       | 8 / 95 / 74 matched                        | Exact ordered/definition comparison, including the four child foreign-key indexes                                                 |
| Source RLS flags                  | 27 tables preserved                        | Existing ENABLE/FORCE flags retained, not blanket FORCE assumptions                                                               |
| Original app runtime policies     | 27 retained                                | Original `circles_app_runtime` authority preserved                                                                                |
| Approved source-policy extensions | 69 verified                                | 27 restrictive client-denial, 28 restricted-admin SELECT, 13 sealed-executor permissive and one restrictive user lock-only policy |

Historical zero-drift comparison counts describe the pre-install captured catalog categories. The installed source-policy extension is explicitly authorized, not hidden or treated as unexplained drift; do not equate the 27 original runtime policies with the total policies targeting every role. Catalog checks read metadata only, never application/account rows. Exact definitions do not prove legacy rows comply with `NOT VALID` constraints.

The 85 mapping dispositions are 38 protected consumer boundaries, 17 source projections, 13 separate identity-lifecycle counterparts, nine mappings to eight native operations, five operational counterparts and three aggregates. The `db15a9a` pin added `trpc:social.publicationStatus`. The earlier `1992245` re-pin left its previous 84 classifications unchanged. These are approved classifications, **not consumer-screen clones or end-to-end passes**.

## Repaired source semantics

| Area                          | Implemented correction                                                                                                                                                                                                             |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Live snapshot / analytics     | Admin-local only; no global source users/host identities/counts or policy-bypassing series. Source data comes through approved readiness-gated workspace projections.                                                              |
| Retired desired-state actions | Unsupported live user/circle/post/stream/report overlays return 410 before auth/database/write; demo remains isolated. Obsolete report helper/reporter executor privileges were removed by the approved bundle.                    |
| Profile                       | ECMAScript trim; UTF-16 name1–120/raw optional-`@`ASCII handle2–48/bio0–2000; source-valid `@a` transport and canonical digest/persistence; no identity/onboarding/media correction.                                               |
| Circle Home/pin               | Source-equivalent welcome/rule trim/bounds/duplicates; independent Home/pin updates; foreign-circle pin redaction and same-parent target checks.                                                                                   |
| Private circle directory      | **CIR-PRIV-001:** unscoped rows/search/counts public-only, including source-platform admins; selected circle passes current serialized exact resource authority. Home fields still need current source owner/moderator membership. |
| Moderation                    | Exact-circle source authority; optional trimmed0–500-code-point decision note only for native moderation; immutable decisions/self/foreign restrictions and same-parent deletion.                                                  |
| Live force-end                | Source-platform exception; missing lease creation and lease→stream order; matching lease/signaling cleanup and replacement safety. No consumer creation/viewer/transport impersonation.                                            |
| Protected boundaries          | Unexpected runtime private SELECT drift fails readiness; aggregate inputs remain narrow; internal sealed-executor dependencies are not runtime access.                                                                             |
| Saved views / state           | Effective trimmed query and empty aggregate query agree with persisted/request keys; current readiness and settled response before success; stale account/role/mode/context work discarded.                                        |
| Read freshness                | Structural cache is separate from actor/session/provider/circle checks; selected reads use the parent lock/current helper transaction before projection/count.                                                                     |
| Coverage UI                   | Classified source, actual source/native readiness and unverified deployment/provider state are separate; no first-login administrator promotion.                                                                                   |

Approved unscoped private-post/platform and exact-content helper exceptions remain deliberately distinct from private-circle directory policy. Ordinary app discoverability, privacy, provider links, consumer sessions, DMs, preferences and onboarding are not console impersonation or raw-data browsing permissions.

## Accepted 1992245 contract re-pin

This section records the `1992245` re-pin. The current pin is `db15a9a3531ce3d7c126085b838f9d8607e4ae5c`, in Current result above.

The new app source changes protected parent/current-role serialization, optional backward-compatible six-digit membership cursors, ordinary live parent-before-lease/stream checks, signed OpenID/missing-source guards and actor/cache/editor fences. The admin material-contract review found no new mandatory mapping/table/native control/SQL/grant blocker. The console offset-based exact-circle membership directory is not required to adopt the ordinary app cursor protocol; consumer state remains private.

The generated inventory and all 84 mappings were revalidated against the actual accepted source. Six production module hashes and 12 procedure declarations changed; 84 IDs and all 15 source SQL hashes are unchanged. The generator's code baseline now equals its selected accepted commit rather than the superseded October26 constant.

[Accepted-source delta and test receipt](app-repin-1992245-20261027.md) and [circle-directory privacy proof](circle-directory-privacy-20261027.md) record that re-pin. The app's blocked canonical transport and a reported fixture-only CI failure are not falsely reported as a new checkpoint or overall CI success.

## Reproducibility and executed evidence

```sh
node scripts/generate-app-parity-manifest.mjs --app <clean-accepted-app-checkout> --verify
python3 scripts/verify-app-parity.py --app <clean-accepted-app-checkout> --output <private-results>
```

Inventory generation inspects source without importing app modules or opening a database and rejects dirty/mismatched source. `docs/app-capability-matrix.md` and `shared/app-parity-mappings.json` provide complete classifications. Catalog comparators consume saved metadata without executing SQL; source/live security extension evidence is separate from baseline artifacts.

Fresh accepted-re-pin checks: **340 admin tests /45 files**, TypeScript and production build passed; **19 focused accepted-app tests /6 files** passed under Node22.23.4 in an isolated checkout with production credentials removed. These focused app tests are not a full838 rerun, real provider, native or deployment proof. The immediately preceding circle repair passed **64 local PostgreSQL assertions**, including17native tests and private directory/search/count/scope/post-exception behavior. Original complete source/local parity proof remains in `docs/parity-verification.md` as historical executed evidence, not production account proof.

## Remaining operational gates

The approved SQL remains byte-identical at SHA256 **`db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`**. Do not rerun it or apply a changed payload without approval. Initial owner creation is schema-owner-only and must use an approved existing source identity; the app/runtime cannot self-promote.

`circles_admin_runtime` has a password. `CIRCLES_ADMIN_DATABASE_URL` is still a deployment secret outside this repository. There is no operator, MFA session, or deployment. Feature toggles and `reportThreshold` stay unimplemented as mobile enforcement. Consumer boundaries and unrelated deferred Phase 2/3 work remain separate.

## Fixture-only successor observed at 09:21 UTC

The notes in this section and the next describe app `878b8af` as it was observed that morning. They are not the current pin.

App GitHub main advanced to `878b8af4ed917f9b19f6e967fe21b1e9eb65c259`, tree `827777a0a5f1d4a75d44bbf142f8acb4d519af74`. Independent Git comparison verified exactly four changed paths: `TODO.md`, `docs/shared-parity-20261027.md`, `scripts/run-email-identity-e2e.mjs`, and `tests/email-identity-runner.test.ts`. Production `server`, `shared`, `drizzle`, all committed source migrations, package and lockfile are unchanged. The **1992245 production-contract manifest remains valid**; its clean exact-source verification input is still the detached1992245 checkout, not an arbitrary successor checkout. The fixture fix does not authorize new SQL or operational activation. The app task reports focused/local identity drill success, but successor CI is pending and no managed checkpoint is claimed. The earlier failedCI40479331760 remains recorded.

## Reported successful successor CI — 09:25 UTC

The coordinating app task reports verified CI **40480138024** for exact fixture-only successor **`878b8af4ed917f9b19f6e967fe21b1e9eb65c259`**: all four jobs/steps passed, including API checks, web/iOS/Android JS exports, featurePG17, rawidentity/store and provider-mockedHTTP/session steps. Its downloadedJUnit reports **840tests /167files /0failures /0errors /0skips**. This is attributed app-task remote evidence, not a new840-test run by the administrator task. The previous CI40479331760 failure remains historical; earlier successor-pending lines above are superseded by this dated result.

The separately verified1992245 production contract,66module/15SQL hashes and84mappings remain unchanged. The source declaration delta is **12 =11live +social.membersPage**, not11. App managed checkpoint remains blocked; remoteCI success does not establish native binary/provider/account/operational parity or authorize installation/opt-in/deployment/publication. All administrator credential/owner/real-session and optional integration gates remain unchanged.
