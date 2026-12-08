**Author:** Grok.

# Circles Admin

The confirmed blueprint is the approved plan. The existing Circles coral (#ED604A), porcelain (#F9F8F5), charcoal (#242825), sage and ring brand are retained. This is a separate React web application with an Express API, not a change to the mobile app or its app identity. The optional managed Database power-up was not selected. Existing Circles PostgreSQL can be connected using a dedicated credential after an isolated migration rehearsal and explicit activation; no production records or schema are changed in this task.

## Security scan and release-candidate automation — 31 October 2026

- [x] Scanned the current GitHub source with full and production `pnpm audit` (zero advisories), the checked release-security policy, strict source/test/script type checks, complete credential-free tests, production build, format and diff hygiene. The high-confidence tracked-source credential scan found only a deliberately constructed negative-test fixture and no configured credential. GitHub dependency-alert, code-scanning and secret-scanning APIs returned `403` to the available credential, so their repository-side alert state is not asserted.
- [x] Restricted Security validation to pull requests targeting `main`, pushes to `main`, manual dispatch and `v*-rc.*` release-candidate tags. The policy verifier fails closed if privileged/chained/release/scheduled triggers, secrets, OIDC write access, deployment or publication paths are added. RC tags produce existing short-lived validation evidence only; they cannot deploy.
- [ ] A staging or production deployment workflow remains separate until a deployment provider and target, protected approval model, dedicated runtime secret, approved HTTPS origin/TLS, fresh owner-authorized database readiness evidence and real-account acceptance are supplied. Do not treat an RC tag or CI artifact as deployment approval.

## Managed codebase maintenance — 30 October 2026

- [x] Removed only source artifacts proven unreachable from the application, tests, and retained platform compatibility boundaries: the empty Drizzle relation module, unused shared type/error barrel, and obsolete public-directory placeholder. REST, tRPC, platform-helper, Drizzle runtime, security, SQL, fixture, and historical-evidence contracts remain intact.
- [x] Consolidated duplicated client request-error helpers and removed an unnecessary UI type escape without changing loading, abort, error, accessibility, authorization, or console behavior; added focused regression coverage for the shared helper.
- [x] Added explicit `test:python`, `test:all`, `check:tests`, `check:scripts`, and `check:all` commands. The hosted security workflow now runs complete credential-free tests and strict source/test/script type checks; PostgreSQL fixtures remain opt-in and no production credential, database, provider, operator, or activation was touched.
- [x] Removed stale path aliases and placeholder assets, prevented local OCI/audit evidence from being committed, and distinguished already integrated enhancement work from historical handoff instructions. The Docker context is unchanged because no Docker engine is available in this sandbox to validate a context reduction.
- [x] Verified strict source/test/script TypeScript checks, 410 Vitest tests, credential-free Python contract suites, formatting, production build, release-security policy, diff hygiene, and direct managed-preview routes before saving the managed checkpoint. No publication is implied or requested.

## Permanent managed website delivery — 30 October 2026

- [ ] Recreate the existing Circles-Admin preview as the permanent website, preserving the current pages, navigation, content, interactions, and visual design rather than replacing it with a starter application.
- [ ] Keep the existing responsive console usable on desktop, tablet, and mobile screen sizes, including the current accessible navigation, loading, empty, and error states where the interface requires them.
- [ ] Configure production server routing so every existing console URL can be opened directly, while retaining the unauthenticated health endpoint and the current application/API behavior.
- [ ] Prepare a reproducible production container deployment with optimized assets and private-admin-appropriate metadata; no public indexing, credentials, production database changes, operator provisioning, or provider activation are implied by deployment.
- [ ] Save the managed project as a canonical checkpoint and publish the verified permanent version, then record the deployment URL and any remaining runtime-secret/activation gates.

- [x] Secure administrator sign-in, session handling, and role-based access control. Production requests validate Circles Admin JWTs, application identity and expiry; administrator authorization is server-side and fails closed. Logout revokes durable admin sessions. Demo is an explicitly labeled client-only workspace, never an authentication bypass for live APIs.
- [x] Overview dashboard with key platform metrics, recent activity, and items requiring attention; date selection changes the displayed analytics and CSV export uses current data.
- [x] User directory with search, filtering, profile inspection, account status controls, and administrative actions; dangerous actions require a reason and confirmation, protect self and owner accounts, and produce audit records.
- [x] Circle management with searchable listings, membership visibility, status controls, and circle-level administrative actions; preserve circle owners and distinguish platform roles from circle membership.
- [x] Content moderation workspace for reviewing posts and other user-generated content, with removal and restoration actions; private direct-message bodies are not available to administrators.
- [x] Reports and moderation queue with report details, resolution states, reviewer notes, and enforcement actions; prevent self-review, keep resolved decisions and reviewer history.
- [x] Administrative analytics with date filters and visual summaries of users, circles, engagement, and moderation activity.
- [x] Platform configuration area for manageable app-wide settings and operational controls; settings save persistently in demo workspace or connected database and distinguish configuration from mobile-enforced operation.
- [x] Audit log recording administrator actions with actor, target, action, and timestamp details, filters and CSV export. Live database role cannot update or delete audit records.
- [x] Responsive, accessible standalone console with navigation, global search, detail drawers, loading/error/empty states, role permissions and live connection status. Include a read-only integration reviewer after implementation.
- [x] Integration delivery: credential-free build/tests, additive PostgreSQL migration and activation documentation, health/readiness endpoints and unchanged mobile source. Standalone source committed and accepted on canonical main.
- [x] Version history confirmation: GitHub `circles-admin` branch `cursor/admin-panel-fixes-df17` is the admin work history. The accepted app pin is `db15a9a3531ce3d7c126085b838f9d8607e4ae5c`. No structured Circles Admin checkpoint receipt was returned, and none was invented.
- [ ] Production activation: dedicated PostgreSQL credentials, applied migration, explicitly provisioned operator roles, mobile enforcement integration and real-account verification. Remains open until genuinely completed; no demo rows are inserted into production.

## Evidence

TypeScript checks and 90 credential-free unit/rendering/HTTP tests pass. The finished interface and all 11 route declarations are served in Preview. An independent read-only integration review was completed; confirmed OAuth, legacy-route, role-protection and SQL permission seams were corrected. Twelve actual PostgreSQL 16 checks pass in a disposable Unix-socket cluster: migration/readiness, snapshot/privacy, owner session metadata, protected owner fields, source SELECT-only permissions and excluded message tables, settings/idempotent replay, immutable audit, reversible post state, durable session revocation, disabled-before-activation mutations, append-only report decisions, and desired stream state. No production credential or database was used. Real operator login, production deployment and mobile enforcement remain open.

Overview snapshots are bounded to 100 recent records per directory, 20 memberships per circle and 200 audit records. Live Users/Circles/Content/Reports/Live and Data & schema now use historical server-side search/pagination over approved source resources; protected/aggregate-only values are explicitly excluded. Analytics covers the full latest 90 days and platform totals are separate database aggregates.

## Supabase parity request — 24 October 2026

- [ ] Full parity with the actual Circles Supabase database: account for every selected model's tables, fields, data types, enum/check values, relationships, defaults, role/resource permissions, authorized operations and pagination; preserve protected/private and append-only resources instead of granting unrestricted CRUD.
- [x] Resolve the material model boundary: real Supabase has 27 `circles_app` tables, 54 UUID-based `public` tables and five supporting `private` tables. Current mobile source and console target `circles_app`; the proposed `circles_admin` schema is absent in production. Do not merge identities or silently reclassify the public model as unused.
- [x] Implement and rehearse the selected adapters and UI coverage against actual metadata using isolated fixtures; keep production unchanged until specific live changes are authorized. Supabase metadata access has been authorized, but runtime credentials, live migration, role provisioning, enforcement and real-account verification remain open.

### Selected parity implementation

The user chose current mobile-app model only (`circles_app`) on 24 October 2026. The `public`/`private` UUID model is not selected for administration. Preserve existing visual design and separate operator identity. Full parity means all 27 selected tables are explicitly accounted for as managed, aggregate-only, append-only, operational or protected, with their actual columns and constraints visible in the coverage contract; it does not mean unrestricted editing of private/system data.

- [x] Database & schema workspace: display verified 27-table inventory, real column/type/enum/nullability/default/relationship and RLS metadata, coverage/privacy classification, connection/readiness issues and source-vs-runtime parity. Clearly distinguish captured schema evidence from current live introspection.
- [x] Server-backed Data Explorer: search, pagination and bounded total counts over approved `circles_app` resources, with allowlisted fields and role-aware read permissions; never load secret/session/signaling payloads or private messages. Remove the 100-record historical directory limitation via server-backed access.
- [x] Source-field management: named validated edits for actual safe profile/onboarding and circle/home fields, membership transitions and comments where supported by domain invariants; every approved write rechecks active operator authority inside a serialized transaction and includes an immutable audit reason.
- [x] Mobile moderation parity: expose real moderation cases/actions alongside raw reports, distinguish source decisions from admin desired states and prevent inconsistent/self-review operations. Never claim an admin overlay is already enforced by mobile source.
- [x] Source-equivalent disposable PostgreSQL fixture and metadata checks: use all current mobile model tables/columns/constraints, test restricted roles, protected-field exclusion, searchable historical pagination, role/resource validation and mutation rollback. Keep live schema changes and runtime connection verification open until explicitly authorized and actually completed.

### Final parity evidence

The selected implementation covers 27 tables / 183 columns / 8 enums / 95 constraints / 70 indexes. All 90 tests, TypeScript and build pass. The UTF-8 source-shaped PostgreSQL 16 rehearsal under a non-superuser owner passes 12 control-plane plus 13 native checks. Actual Supabase metadata confirms UTF8, 27 mobile tables and zero admin tables; production was not modified. Native profile/member IDs are explicitly user IDs, unequal/colliding fixtures pass, and SQL enum/NULL-role, scoped home/report, role-loss replay, immutable auditing and lock-only privileges are proven against real isolated PostgreSQL.

Source-field management is intentionally public-profile name/handle/bio, circle welcome/rules/pin and membership transitions. Onboarding/preferences/auth/media ownership are protected and comments are scoped read-only, not arbitrary impersonating edits. Unsupported suspension/verification/pause/restore exist only in demo; current source statuses are not overlaid. The original demonstration outcome checkmarks do not certify unsupported live fields.

Schema-aligned implementation is complete; the Full parity and Production activation outcomes above remain open for dedicated credentials, approved additive production SQL, operator provisioning and real-account/device verification. No full live parity or production publication is claimed.

## Supabase RLS and role authentication — 24 October 2026

- [x] Preserve all existing `circles_app_runtime` policies; all 27 source tables already have RLS. Add restrictive anon/authenticated denial without changing mobile identities or source data.
- [x] Harden administrator control-plane policies from PUBLIC-targeted access to explicit runtime/native role policies with fixed trusted-owner auth helpers; immutable audit/review history and lock-only native identity privileges remain intact.
- [x] Supabase Auth sign-in with memory-only email/password and TOTP MFA; server verifies exact project token identity/issuer/audience/expiry/session and aal2 before issuance. Existing Circles Admin authentication remains supported. No signup, user_metadata role trust, implicit email/account merging or first-login admin.
- [x] Protected, owner-provisioned Supabase UUID-to-operator mapping and durable provider session binding; recheck active operator/source identity/provider session/link on reads and native writes, with fail-closed revocation and logout.
- [x] Isolated auth-shaped PostgreSQL policy/permission/revocation rehearsal, negative token/route tests and credential-free TypeScript/build checks; save source to connected GitHub.
- [ ] Apply reviewed changes to live Circles Supabase only after approval of the exact SQL bundle. Provision no real owner/admin identity until an explicit account mapping is supplied and approved. Runtime credentials, real Supabase/MFA account flow and live activation remain open until completed.

## Coordinated mobile/panel fixes — received 24 October 2026

- [x] Snapshot users directory is owner/admin-only; analyst gets no host identity; pending members excluded; Live right now derives readyAt plus a matching fresh 45-second host lease while raw historical status is retained.
- [x] Legacy live stream.end is rejected before any overlay/audit write; named stream.forceEnd retains source platform-admin authority and takes lease before stream, with a deterministic concurrent heartbeat/end rehearsal.
- [x] Operator provisioning links only an existing source openId of at most 64 characters, never creates/promotes a mobile account; self-edit uses openId identity in UI and real operator UUID backend; Team/Audit provide bounded server search/pagination beyond summaries with current-role privacy.
- [x] Authenticated readiness uses full sourceParityStatus; retained-record analytics labels do not claim event history/DAU; live feature flags stay locked and backend-rejected until the separately approved mobile consumer is verified, and reportThreshold remains unimplemented.
- [x] Public profile avatar/cover render only the existing allowlisted fields but are excluded from CSV locators; no media mutation or private projection broadening.
- [x] Separate prepared-only five-key mobile reader has no direct table/client privileges, locks singleton settings FOR SHARE before mobile source locks, and supports explicit inactive/opt-in fail-closed app behavior; production provisioning/activation remain unapproved.

Security evidence: `docs/supabase-security-validation.md`; 134 tests/build/typecheck and isolated 12 control-plane, 14 native, 11 Auth/RLS, 3 optional-reader checks pass. Live production migration/provisioning and real-account/device verification remain open.

Validated security/parity source pushed to `mattwms76/Circles-Admin` main at `3839f3850b115eb9da4792ede309c7e4b944b5e4`. No production migration, account provisioning or publication has been performed.

## High-priority audit remediation — 26 October 2026

- [x] Review the exact token-renewal and executor-role reproductions against clean base `9bb9ae17ae09418ff8f921c75752824be8deb488`; preserve existing Circles Admin and Supabase authentication, source authorization and separate mobile/admin identities.
- [x] Eliminate application-JWT renewal after durable logout or provider-link/session revocation. Bootstrap may restore only the same validated, current durable token, without inserting a session, extending expiry or converting a Supabase-bound identity to Circles Admin. Reject undeclared external Preview assertions until a separate trusted contract exists; fresh sign-in remains through existing verified OAuth or Supabase MFA. Add positive and negative HTTP/session regressions.
- [x] Seal native-executor role prerequisites and readiness: reject unsafe retained attributes, unexpected incoming/outgoing memberships and function EXECUTE grants. Preserve only the explicitly trusted schema-owner administrative edge where necessary, with no SET/INHERIT access. Dirty-role exact-bundle installation must fail atomically before source privileges/DDL commit; clean install and native operation rehearsals remain valid. Prepare additive upgrade checks without applying production SQL.
- [x] Patch the compatible Express/body-parser lockfile chain for CVE-2026-111181; disable request inflation when unnecessary and keep bounded JSON/urlencoded parsing. Encoded requests must reject safely before authentication; normal JSON/forms and size-limit behavior remain intact. No hostile request is sent to the resident service.
- [x] Format all 18 files listed by the audit, preserve generated schema data and existing lifecycle permissions, and require a clean equivalent Prettier check.
- [x] Run credential-free TypeScript, the full test suite, the production build, targeted vulnerability regressions and synthetic PostgreSQL security/native/reader drills; review integration read-only and save the completed source to the connected canonical GitHub repository. Keep production installation, accounts, credentials, real-provider/browser validation and publication unapproved.

Final credential-free checks: 149 tests in 20 files, TypeScript, audited formatting scope and production build pass. Exact-bundle 12/14/11/3 synthetic PostgreSQL checks and sealing 3 dirty rollback / 4 clean / 4 drift assertions pass. Production SQL, credentials, real-provider/browser validation and publication remain unapproved.

## Ordinary-app authentication review and GitHub saving — 26 October 2026

- [x] Check the dirty auth candidate and upcoming canonical/GitHub bundle preparation against current task and remote evidence. Preserve the earlier five-UI baseline and candidate history; email source is now accepted at managed `0272aa3b` and independently verified GitHub `3d0602e` with tree `759e3c9360f897d42c707b5531a81fb2e335b666`. Preserve separate mobile/admin repositories.
- [x] Inspect the exact API actor authorization logic enforcing end-user resource isolation without per-user Supabase JWT RLS, citing validated session/user context, current membership/role checks and representative resource-bound operations from the accepted source.
- [x] Review the local PG17 HTTP drill and provider-link schema details for the email/password candidate. Distinguish mocked-provider/raw-schema tests from actual store/session HTTP proof; retain real account, email, native and production-install gaps. App-task parent rerun reports 12 executed/passing HTTP/PG17 cases with real routes, mapping/session stores and durable signing/verification/revocation; provider mock and fixture actor lookup remain explicit. Final source is accepted with 654 tests and lint/integration checks reported passing; exact-source CI remains pending, not claimed passed.
- [x] Commit and push all ready review/source changes to their correct GitHub repositories; save admin review documentation here, let the app task preserve its managed-canonical and authorized mirror workflow, and do not stage credentials or pretend its unaccepted dirty candidate was pushed. Accepted app GitHub `3d0602e` and admin confirmation `45cfba7` are independently verified pushed; private backup `17251cc` is reported clean/pushed by the app task. Exact-source CI, runtime activation and production approvals remain separate.

## Six admin enhancements — 26 October 2026

- [x] Filtered bounded audit exports: owner/admin date-range and action filters, stable cursors and explicit row caps; preserve moderator redaction, formula-safe CSV and record immutable export outcomes. Never offer unbounded or broader private-data exports.
- [x] Private saved scoped views: save only operator-owned mode/role-isolated table/query/scope/limit preferences, never rows or notes; bounded view count, rename/delete/load, reset pagination and revalidate current role/scope through live APIs on use.
- [x] Actionable schema-drift dashboard: safe typed issue codes, table/capability groups, read/write blockers and expected/observed non-sensitive metadata where verified; linked remediation guidance; no raw SQL/function/secrets or misrepresented captured/live readiness.
- [x] Session controls and team security summary: self-only revoke-other-sessions retains the current session and rechecks authority; owner/admin aggregate count/expiry posture only; no tokens, fingerprints, provider subjects, IPs or cross-user session browser.
- [x] Circle-scoped review handoffs: capped claim/release worksets for provisioned operators with current exact-circle source authority; membership loss/revocation/foreign-target denial and concurrent claims safe; handoffs never grant permissions and final decisions remain existing individually authorized named native operations. Prepare additive private storage, fail closed when absent and do not apply live SQL.
- [x] Accessibility and interaction coverage: readable chart-data disclosure, mobile-navigation focus handling, valid filters and keyboard search/skip focus; stubbed DOM interaction tests for navigation/forms/logout, no real accounts/provider/customer fixtures.
- [x] Integration and verification: one read-only integration review, credential-free full unit/DOM tests, TypeScript, affected formatting, production build and disposable PostgreSQL enhancement/auth/native drills; resolve confirmed seams, document evidence and save accepted source to the existing standalone GitHub repository. Retain live installation, real-provider/device and publication gates.

## Phase 0/1 execution and targeted reproduction — 26 October 2026

- [x] DQR-01: keep `/api/health` liveness-only; add cached single-flight no-store `/api/ready` using configuration and bounded SELECT 1, only `{ready:boolean}`. Missing/malformed/failed/successful configuration, cache, concurrency and redaction are verified with injected pools; metric/events allow only category, approved request ID and error class/SQLSTATE, never raw errors/SQL/DSNs/bodies/PII. Do not change live hosting configuration or claim configured deployment proof.
- [x] Phase 0 SV-01 contract: document fail-closed parity/read readiness shared by manual/saved/direct live data reads. Structural caching is bounded and must not cache actor/session/resource authorization. Phase 2 UI implementation remains pending unless strictly necessary for this backend contract.
- [x] DB-BOUNDARY-01: additive owner-aware INSERT protection and schema-owner-only fixed-search-path first-owner routine; runtime/API/executor cannot execute it or insert/promote an owner. Exactly one initial routine success then denial. Validate exact runtime LOGIN/NOINHERIT/nonprivileged attributes and both membership directions before grants and in readiness; allow only schema-owner ADMIN-only creator edge with SET/INHERIT false; unsafe retained roles abort atomically, never silently repair. Preserve existing owner records and immutable audit.
- [x] DA-AUTH-01: scoped page/count/home queries use one transaction/client with parent-circle compatible read lock, current durable actor/session/app/provider and membership recheck before final projection. No raw source UPDATE grant to runtime; use a narrow reviewed boolean helper with catalog checks. Two-client removal-first denial and reader-first completion cover private posts/members/reports/moderation actions/chat. Never resume pool.query after scoped authorization.
- [x] DA-LEGACY-01: unsupported live user/circle/post desired-state actions return 410 before connecting/writing any overlay/audit even with the old enforcement flag enabled. Preserve client-only demo behavior and supported named exact-circle native operations.
- [x] HD-01: handoff readiness requires the exact named SELECT/INSERT/DELETE policies, commands, sole runtime role, permissiveness, true predicates and no extras; retain table/FK/RLS/grant/helper checks. INSERT false predicate and duplicate SELECT/no INSERT fail closed in catalog/actual PG fixtures; approved prepared SQL passes.
- [x] AUD-SES-01: preserve canonical six-digit UTC SQL as-of in response, signed cursor and exclusive predicate, never JS Date millisecond rounding. Test .123789Z and actual PG multi-chunk boundary rows with no gap/duplicate/post-as-of inclusion.
- [x] AUD-SES-02: derive application ID server-side for actor/self/team/revoke queries; foreign-app same-operator sessions are absent/unrevoked; own-app siblings count/revoke correctly; zero-session team operators remain listed. Unit and actual PG/RLS proof.
- [x] Run the four pinned edge-case reproductions (saved readiness, saved whitespace, audit as-of, compact-navigation shortcut) with only synthetic DOM/HTTP/SQL seams; preserve before/after outcomes and expect Phase 2/3 defects to remain unless covered by Phase 0/1.
- [x] Deliver detailed Phase 2 and Phase 3 items with all acceptance criteria, effort, prerequisites and unchanged scope; do not implement unapproved follow-on phases.
- [x] Integrate/review Phase 0/1, run credential-free full tests/typecheck/affected formatting/production build and disposable PostgreSQL drills, update runbook/bundle hashes and save to connected GitHub normally. Keep exact live migration approval, real-provider/account proof, feature activation and publication open.

Production installation, actual configured-environment/provider/account proof, optional feature activation and publication remain **not performed and separately gated**. Phase 2/3 implementation is not part of this completed source pass.

## Full app/admin parity — 27 October 2026

- [x] Exact accepted app source, admin baseline and full capability inventory: pin commit/tree; every app API procedure and all27 source tables map to an approved console/native operation, role/scoped read, non-identifying aggregate, explicitly protected boundary or honest unavailable state. Preserve separate operator vs source-user vs circle roles and do not auto-create/link/promote identities.
- [x] Semantic/authority parity: align approved admin field limits and normalization, enum/role transitions, parent-target containment, private/approved/pending visibility, serialized current session/provider/resource checks, immutable moderation and native lease/generation behavior with the app. Fix only confirmed admin mismatches, preserve consumer-only/private operations as explicit exclusions, and never add generic source CRUD or global moderation.
- [x] Truthful parity/readiness UI: distinguish captured contract from source-verified coverage and installed/live-ready capability checks; missing/mismatched required schema/routines/resources remain disabled/fail-closed with actionable sanitized diagnostics. No false operational100% claim while admin/identity/reader additions remain uninstalled or real sessions/providers are unverified.
- [x] Reproducible verification and saving: machine-check complete app procedure/table/native-action mapping against the pinned source, focused mismatches tests plus full credential-free admin suite/type/build and disposable SQL/native/cross-source contract drills; independent bounded integration review, documented evidence/intentional privacy boundaries/remaining deployment blockers, normal push to the existing standalone GitHub repository. Do not alter app production/source, providers/accounts/feature opt-in/SQL or publish.

### Confirmed closure repairs from eight-domain comparison

- [x] Retire legacy live source snapshot rows/readiness assumptions and90-day global reactions/reports analytics. Snapshot stays admin-local; no source email/openId, cross-circle memberships, unscoped report reasons or overlay state misrepresented as native moderation. Data browsing remains readiness-gated through exact approved source projections; demo remains intact and live overview communicates unavailable/restricted metrics honestly.
- [x] Retire legacy live `report.resolve` at HTTP and direct service boundaries with410 before any database/auth selection or overlay/audit/source write; remove live overlay review/subjectidentity displays. Native exact-circle `moderation.resolve` remains the only source-resolution operation.
- [x] Match app profile trim/UTF-16 rules in UI/API/nativeSQL: name1..120UTF16, rawhandle2..48ASCIIoptional@, bio0..2000UTF16 afterECMAScripttrim;60emoji name and1000emoji bio accepted,61/1001 rejected. Keep userId targets, media/onboarding/identity exclusions, protected targets and immutableidempotentaudit.
- [x] Match native moderation optional trimmed note0..500codepoints, including blank keep/remove; retain nonblank minimum for unrelated native operations, safe self/foreign denials, immutablefinaldecision/replay and same-circle source deletion.
- [x] Suppress a stored foreign-circle pin during scoped home reads, while same-circle/null pins remain valid; no broad grant/read added.
- [x] Ensure force-end creates-or-locks even a missing host lease before stream row locking; matching lease only release, payload-blind signaling purge, no viewer identity/write, mapped source-platform-admin authority and concurrent lifecycle assertions preserved.
- [x] Extend runtime readiness drift checks to all protected conversation/participant/preference/receipt/provenance fields and only approved activity/upload aggregate inputs; unsafe laterSELECTgrant blocks source readiness and data projection rather than silently leaking private data.
- [x] Saved queries trim after bounded validation, force aggregatequery empty, canonicalize oldlocalvalues defensively, resetrequestkeys, renderresultbeforeLoaded and preserve account/role/context cancellation. Complete client saved-readiness gating where needed for this fail-closed parity contract.
- [x] Explicit identity/consumer-private and capability coverage status never claims selected27-table readiness equals full identity or two-app parity; all84API/transports and27tables/8nativeoperations classified, duplicates/missing/unexpected mappings rejected, unknown/missing coverage fails full-parity presentation closed. No private provider/mapping/session rows or additionalgrants.

### Database parity follow-up — 27 October 2026

- [x] After app-parity repairs settle, compare the selected `circles_app` database contract including every table/field, enum, constraint/index and captured RLS/role expectations with current read-only catalog metadata. Retain protected fields/tables as explicitly denied or aggregate-only rather than adding generic CRUD. Distinguish any metadata-shape differences from actual drift, and keep source vs admin-local vs ordinary identity schemas separate.
- [x] Complete the independent review’s final native least-privilege/normalization repairs: remove obsolete report-overlay SQL helper, its runtime EXECUTE and executor reporter-read dependency; align direct circle Home welcome/rule trimming with ECMAScript source semantics. Verify convergence/no stale callable/grant, direct blank/duplicate Unicode rule denial and unchanged current source-authority/native-operation behavior using local fixtures.
- [x] Save complete app/database coverage and executed verification evidence. Database credentials, reviewed SQL/role/account provisioning, installed-schema checks and real session/provider/deployment parity remain explicitly open pending approval; never report operational100% solely from source mapping or tests.

Verified source/captured-current database checks: 332 tests / 45 files, full build/types, 79 combined PostgreSQL assertions plus separate runtime/executor checks; 183 fields and 227 enum/constraint/index/RLS definitions match. Existing real-session/provider/installation/credential/operator/deployment gates remain open. Accepted-target implementation ff85236289a3645b4aa00061444553eff7784eae is verified pushed to Circles-Admin/main.

- [x] Re-pin the accepted app manifest to GitHub `db15a9a3531ce3d7c126085b838f9d8607e4ae5c`, tree `d4e523ca72f70657ab19090a90a55c33c6e31511`. The inventory is 85 capabilities and 70 modules. The new procedure is `social.publicationStatus`, classified as an operational catalog probe with no admin receipt browser. Reported fixture-successor CI 40480138024 passed. Operator, provider, and deployment gates remain open.

## Exact approved SQL installation — 27 October 2026

- [x] Apply only approved SHA256 db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5 to project vvclcsqletcxzoaayqzq once; migration20261027090357 returns success and is recorded. Eight private admin tables have FORCE RLS; role paths, client denial, immutable owner/audit triggers, native routine/searchpath/ACL/private-column contracts checked; actual catalog checker9queries/zeroissues.
- [x] Preserve source183fields95constraints70indexes8enums, original27app-runtimepolicies; explicitly record approved runtime/native/client-deny RLS extensions rather than unexplained drift. No source/account rows queried or modified. Ordinaryidentity/optionalhandoff/reader remain absent; no credential/password/operator/provider/optin/restart/deploy/publication performed.
- [ ] Dedicated runtime secret/password, first-owner/link/MFA enrollment and real app-bound session/resource checks require separate authorization; localadmin remainsconfiguredfalse/ready503. No live100%parity claim or installation approval for optional integrations/futurehashes.

## CIR-PRIV-001 — exact-circle metadata only

- [x] Unscoped circle directory/search rows and totals always exclude private circles for every operator/source-platform role. A selected circle must still pass current transaction-bound exact-resource authority; failed/pending/foreign scopes return no projection/count. Preserve approved source-platform private-post/global exceptions and existing membership-checked Home fields. Do not broaden the matrix, edit SQL/roles, install or activate anything. Negative/positive scoped and row/count regressions, isolated PostgreSQL evidence complete:22focused/339fulltests45files,64localPGassertions17native,types/build/format and independent review pass. Future app manifest re-pin remains pending its accepted SHA.

- [x] Save/push the verified repair and test receipt to the separate admin GitHub repository; implementation c068d54c937cd86ee374343abf83eac7c155957d pushed. Retain approved SQL hash, runtime/account gates and pending accepted-app re-pin.

## Accepted app re-pin — 1992245

- [x] Regenerate the full production-module/API/SQL source manifest from clean accepted GitHub app199224560485407047832dea0d0a873cbabcd78e/tree26e8ea529beda7701ea9b8ccab84e1bf5b58f061. Revalidate all84 mappings,27table boundaries and8native semantics; review optional exact membership cursor, parent/current-role reads, live lifecycle and missing/signed actor/cache fences. Do not treat blocked managed transport or pending CI as a checkpoint/pass. Preserve db5ba7c installed SQL, ordinary identity, reader/handoff/provider/DSN/operator/activation gates; source freshness docs updated; actual66hashes/6changedmodules/12changeddeclarations/84unchangedIDs+classifications/15unchangedSQL verified,19focusedapp/340fulladmin tests/types/build pass; independent material review has no blocker.

- [x] Save/push accepted re-pin manifest, test and receipt without publishing; keep reported fixture-only CI failure/successor pending and real operational gates separate.

Accepted re-pin implementation21d63d85cc9e1b05315084b0882d09b3499a40af pushed to Circles-Admin/main. Fixture-only app878b8af leaves production1992245 contract unchanged; reported successor CI 40480138024 passed. No new activation.

## Standalone admin codebase cleanup — 27 October 2026

- [x] Remove only proven unreachable frontend/backend starter files and unnecessary imports, retaining every mounted admin feature, live/demo distinction, session/bootstrap/CSRF/role/resource/privacy guard, platform hook and meaningful test. Do not delete prepared SQL, certificates, fixtures or audit receipts; do not modify the app repository or installed db5ba7c SQL.
- [x] Prune package declarations only after import/config/test/script evidence shows no consumer; preserve pinned package-manager lifecycle permissions, patched parser override and required build/test/runtime dependencies. Add repeatable tracked-file format/check and strict unused-symbol checks; prevent generated caches/backups/runtime output from being reformatted or committed.
- [x] Verify full admin tests, strict TypeScript/unused symbols, formatting, production build, clean source manifest and preserved84/27/8 mappings; inspect cleanup integration, run actual local PostgreSQL regression only if relevant server behavior changes. 347tests/46files, strict types, formatting/build, complete local PostgreSQL and boundary drills pass; independent review no blocker. Keep all operational credentials/owner/account/provider/optional-integration gates open.

- [x] Save accepted cleanup and complete receipt to the separate GitHub repository without deployment/publication; final source manifest/installed SQL/authority mappings must remain byte-identical.

Cleanup implementation19ecd65646974948a37833ec58c78806616d216f pushed to Circles-Admin/main;69unreachablefiles/47unuseddirectpackages removed,347tests46files plus affected7formatter checks/frozeninstall/strictformat/types/build/alllocalboundaries pass. No SQL/app/runtime activation change.

## Read-only database audit and prepared maintenance — 27 October 2026

- [x] Inspect bounded read-only Supabase metadata/advisors without selecting account/application content or changing production; compare exact selected schema and approved native/runtime boundaries. Report the two invoker-helper path warnings, nine FK index candidates and twelve equivalent policy overlaps without treating private/parallel schemas or zero-policy bindings as disposable. Raw query envelopes and precise database usage statistics remain private.
- [x] Prepare only separately guarded successor SQL: fix the two exact helper search paths while preserving body/owner/security/ACL/wiring; propose concurrent messages/comments/reports/moderationCases child indexes; retire only twelve identical runtime policies while retaining canonical predicates, restrictive client denial, native sealing and immutable audit. Do not rewrite/rerun the installed db5ba7c bundle or apply these drafts.
- [x] Create/update the reusable read-only audit skill with explicit migration-preparation boundaries and offline regression tools; preserve portable credential-stripped local rehearsal scripts. PostgreSQL 16.15 executes 39 checks with complete cleanup; skill regression suite has 26 passes. Existing readiness intentionally rejects exactly four planned new indexes. No PostgreSQL 17/live-account/provider/deployment proof is claimed.
- [x] Save the complete prepared SQL, public audit findings, exact hashes, validation notes, reusable skill and portable fixture tooling to the separate admin repository for the owner's commit/push request; exclude private envelopes, credentials, caches and raw failed-attempt logs.
- [ ] Prepared-draft execution remains separate from source saving: it requires exact-payload approval, current owner/catalog verification, coordinated accepted app/admin index and backup/readiness contracts, and an autocommit path for concurrent indexes. The final draft bundle has local synthetic PostgreSQL 17.11 rehearsal evidence; the historical PostgreSQL 16.15 receipt remains preserved. Neither is live/provider proof, and no ordinary identity/reader/handoff/provider/runtime/account activation is authorized by source saving.

## Security audit remediation — 29 findings, 27 October 2026

- [x] DEP-002: resolve patched proxy-addr and preserve safe trust-proxy behavior with mapped-address regression checks.
- [x] DEP-001: resolve patched Axios/follow-redirects/form-data while retaining fixed OAuth endpoints, timeout and identity semantics; verify fresh dependency audits.
- [x] C-AUTH-001: reject public plain-HTTP allowed origins while retaining explicit safe local development; verify origin/cookie invariants.
- [x] DEP-003: resolve patched path-to-regexp without changing route behavior; retain route-shape coverage.
- [x] DEP-005: patch/remove vulnerable Drizzle runtime dependency without breaking retained schema/tooling.
- [x] DEP-006: patch/remove vulnerable tRPC compatibility dependency without changing public admin REST contracts.
- [x] DEP-007: eliminate affected Lodash resolution through charts and verify dashboard/build compatibility.
- [x] DEP-008: patch/remove affected mysql2 while preserving required Drizzle configuration and PostgreSQL-only runtime.
- [x] DEP-009: patch Zod and retain bounded input semantics and compatibility.
- [x] DEP-010: patch/reclassify Nanoid and retain development cache-busting behavior.
- [x] DEP-011: update vulnerable development/build tooling with pinned manager, reviewed lifecycles, immutable lock and fresh full/production audit results.
- [x] UI-01: remove browser-readable privileged bearer fallback; privileged calls use HttpOnly cookie, stale compatibility entries are scrubbed and never sent.
- [x] UI-02: clear live account/data and invalidate epochs immediately on logout; bound remote revocation and prevent late results restoring data or clearing a newer account.
- [x] DEP-004: patch Express query-parser qs independently of retained body-parser protections.
- [x] DEL-002: establish ownership-correct non-root container runtime; verify the build and effective identity where local tooling supports it, distinguishing deployment evidence.
- [x] DEL-003: remove/bound and restrict development logging collector before buffering; production contains no collector and Preview port remains3000.
- [x] DB-OPS-04: prepare guarded validation for11 named NOT VALID constraints with synthetic PostgreSQL17 proof and explicit historical-data/live-change gates; never repair/delete production rows automatically.
- [x] C-AUTH-002: bound auth exchange request rate, global concurrency and tracking memory without trusting spoofed forwarded IPs; verify rejection/error/cleanup paths.
- [x] AUTH-20261027-01: serialize durable session/operator/current-role recheck before bounded snapshot projection, binding app ID/OpenID/fingerprint/status/revocation/expiry and testing demotion/revocation interleavings.
- [x] X-UI-STACK-01: show generic incident reference instead of raw exception text/stack and prevent credential-like content entering default logs/UI.
- [x] X-EDGE-HEADERS-01: version and test CSP/nosniff/referrer/permissions/HTTPS policy without breaking cross-site Preview; deployed TLS/edge headers remain separately unverified.
- [x] AUTH-20261027-02: prepare and verify independently app-ID-bound sealed native successor and congruent server precheck, without rewriting installed SQL, broadening executor grants or silently activating live integration.
- [x] DB-RLS-01: verify exact two-helper search-path successor on PostgreSQL17, preserving body/owner/invoker/ACL/trigger wiring; live application remains approval-gated.
- [x] DB-PERF-02: verify exact12 duplicate-policy retirements on PostgreSQL17 with equivalent survivors and preserved restrictive/lock/audit policy boundaries; current live policy contract remains unchanged.
- [ ] DB-PERF-03: prepare nine explicit covering-FK index candidates with collision/validity guards, separate autocommit commands and successor contract/owner coordination; do not apply or promise workload gains.
- [x] DEL-005: pin verified container base digest and establish deterministic digest validation/refresh instructions without publication.
- [ ] DB-PERF-05: add bounded workload/dependency-aware review of98 unused-index notices; forbid automatic deletion and keep insufficiently evidenced removal decisions open.
- [ ] DB-DESIGN-06: review existing publish receipt uniqueness and prepare a guarded primary-key proposal only if compatible with current nullability/consumer contract; retain separate publish-owner and live-change approval.
- [x] DEL-006: add least-privileged versioned build/test/audit/container/SBOM checks with pinned action/tool inputs; no deploy, secrets exposure or new public service.
- [ ] Final integrated verification/review/save: preserve db5ba7c installer, app manifest/mappings and separate mobile source; report exact checks, each29 outcome and unresolved production/owner/workload gates.

Verified local outcome: 388tests/51files, strict types/frozen install/format/build/release-policy/zero full and production audits, 83PG17 source/runtime checks, 18runtime boundary checks, 8executor checks and 14production-only smoke assertions pass. Four database checkmarks mean prepared-only verification, not live installation. FK proposals remain partial; unused-index removal and publish-key decisions stay open. Exact-source remote CI/OCI and live activation remain unverified until separately recorded.

### Branch-reported later installation history — imported from `cursor/admin-panel-fixes-df17`

- [x] The incoming branch reports a 27 October 2026 catalog follow-up in which four empty-table child indexes, review handoffs, and the mobile feature reader were installed; it reports a 74-index selected contract, with `circles_identity.provider_links` and a runtime password already present, and no operator, MFA session, deployment secret, or `reportThreshold` enforcement created. This is retained as branch-reported historical evidence only: this merge did not query the catalog, install SQL, provision an account, configure a runtime, or verify these claims. It does not close the remaining partial FK-candidate, unused-index, publish-key, or production-activation decisions above.

## Cursor branch integration — 27 October 2026

- [x] Merge `cursor/admin-panel-fixes-df17` at `909a0cf7f7534e9646d0ea320d17045efa2ea671` into local `main` while preserving security parent `ea8f725e9e7be59d017a57ffb3e1286f9e42bcb9`; resolve all five textual conflicts and retain both histories.
- [x] Preserve cookie-only authentication, immediate account-safe logout, current durable-session authority, bounded outer authentication work and production headers while retaining Cursor's lifecycle, accessibility, dedicated runtime username and 85-capability/74-index source updates. Bound the additional sign-in map and verify its regressions.
- [x] Verify 402 tests in 53 files, strict types, formatting, build, locked install, zero full/production advisories, isolated production-only startup, PostgreSQL 17 source/runtime/executor drills and the affected 39-check maintenance fixture. Retain all installed/prepared SQL bytes and do not execute imported migration histories.
- [x] Confirmed the merge is accepted on GitHub `main`. Exact source commit `1c10524f1fab2fd6019b3f1b163c97cf411edf16` passed the normal [Security validation run 41025380006](https://github.com/mattwms76/Circles-Admin/actions/runs/41025380006) on 30 October 2026, including locked install, typecheck, tests, formatting, build, production-only smoke, zero-advisory audit, OCI SBOM/provenance assertions and non-root/no-network liveness. The checkpoint ran normally without deleting the workflow or rewriting either history.

The merge receipt is `docs/cursor-admin-merge-20261027.md`. Imported later installation claims remain branch-reported historical evidence, not a fresh database audit or activation by this task.

## Approved six-phase design implementation — 5 December 2026

Baseline GitHub 87a2ac8; check:all, test:all, format:check, build all passed before changes. Preserve earlier open production gates. The following design outcomes are authorized for implementation, not production activation.

### [x] DESIGN-P1 — Accessible themes, readable typography, and diagnostic navigation

**Outcome:** A dependable visual foundation in light and dark mode, with readable text and coherent shared controls.

#### Implementation

- [x] Define semantic tokens for primary/secondary text, muted text, surfaces, borders, status treatments, and interaction states in both themes.
- [x] Replace fixed light-theme colors in metric cards, sidebar help, chart disclosures, forms, tables, badges, and related components. Check the complete stylesheet cascade rather than layering another set of conflicting overrides.
- [x] Fix the dark Overview metric totals, guide title, and chart-data disclosure first. Correct dark navigation and chart-label contrast as part of the same pass.
- [x] Move task descriptions, form help, and decision-relevant metadata toward a 14px default. Retain 12px for genuinely secondary details and preserve practical table density.
- [x] Strengthen muted text on porcelain as well as white surfaces. Check active, hover, focus, error, and selected states in both themes.
- [x] Resolve diagnostic navigation semantics. Because “All panels” is a filter-like option, prefer a labeled pressed-button group unless mutually exclusive panels are intentionally adopted. If using tabs, implement keyboard navigation and associated panels completely.
- [x] Preserve visible focus, skip navigation, chart-data disclosure, and existing responsive target improvements.

**Primary files:** `client/src/styles/{tokens,shell,dashboard,operations,workspace,design-audit}.css`; `admin/ThemeToggle.tsx`; `pages/admin/data-workspace/diagnostics-tabs.tsx`; chart components where colors are fixed inline.

#### Acceptance and tests

No pale text remains on light cards in dark mode. Normal text meets at least 4.5:1 contrast and large text at least 3:1, subject to WCAG exceptions; aim above the threshold rather than relying on borderline pairs. The previously measured 1.15:1, 1.08:1, and 1.09:1 combinations are remeasured and corrected. Check theme persistence and reload, focus visibility, and diagnostic keyboard behavior. Capture representative routes in both themes, including chart labels and disclosures.

**Audit coverage:** Findings 1 and 4; diagnostic-navigation follow-up. **Dependency:** Baseline preflight only.

### [x] DESIGN-P2 — Exact action review, protected drafts, and clear unavailable actions

**Outcome:** Operators can verify what will happen, avoid losing meaningful edits, and understand why an action cannot be used.

#### Implementation

- [x] Create a shared, bounded review-summary model using data already permitted in the selected record context. Include the exact target ID, available human-readable identity, circle scope, operation, proposed change, and consequence.
- [x] Repeat that summary in the final native confirmation, not only in the initial editor. Show permitted before/after values for profile and welcome/rules changes, selected pin or membership changes, and the exact moderation decision.
- [x] Repeat case/post/circle identifiers in moderation confirmation. Describe the removal mode only when supported by the current source response; do not infer a hold or irreversibility from the demo.
- [x] Replace generic final labels such as “Apply source action” with action-specific wording. Keep a clear return-to-edit path and preserve required audit reasons.
- [x] Track dirty state in native editors. Guard Cancel, Close, Escape, and other supported dismissal paths when meaningful edits would be discarded.
- [x] Preserve the draft when only the review stage is cancelled. Clear sensitive drafts on account, mode, or scope changes; never resurrect another account’s edits.
- [x] Separate pending, role-disallowed, source-unready, and protected/self-account states. Provide a visible, action-specific explanation instead of relying only on disabled buttons or tooltips.
- [x] Preserve current server authorization, step-up verification, duplicate-request protection, and pending-state behavior. UI summaries must not become authority for an operation.

**Primary files:** `pages/admin/data-workspace/native-action-editor.tsx`; `moderation-confirmation-dialog.tsx`; `pages/admin/DataWorkspace.tsx`; `admin/ui.tsx`; `operations/TeamPage.tsx`; shared dialog code only where necessary. Reuse the Settings unsaved-change pattern rather than creating inconsistent behavior.

#### Acceptance and tests

An operator can identify the exact target and proposed operation from the final confirmation alone. Review values match the submitted payload, including after edits or re-verification. Cancelling review retains the editor draft; confirming discard clears it; ordinary dismissal does not silently lose meaningful work. Account/mode/scope changes cannot reuse stale summaries or drafts. Keyboard users can discover why actions are unavailable. Existing validation, reason collection, protected-owner handling, and pending controls continue to work.

**Audit coverage:** Finding 2 and both parts of finding 7. **Dependency:** Baseline preflight; apply Phase 1 tokens when its visual foundation is available.

### [x] DESIGN-P3 — Domain-oriented source workspaces, guided scope, pagination, and saved views

**Outcome:** Live work feels like administering users, circles, content, reports, and streams—not navigating a generic schema explorer.

#### Implementation

- [x] Define one reusable domain-workspace shell for the five source routes. Preserve the distinct native DTOs, permission rules, and allowed operations rather than forcing demo records and live rows into a misleading common model.
- [x] Give each route a domain-specific heading, record identity, relevant filters, and supported actions. Keep technical schema/catalog information primarily in Data & schema.
- [x] Make mode differences explicit. Reuse visual patterns where possible, but clearly label demo-only behaviors. Do not add suspension, verification, pause, or other fabricated live statuses to achieve apparent parity.
- [x] Add persistent scope labels and a guided route to select or find an authorized circle/post. Use existing permitted reads. If an authorized chooser cannot be supported without backend changes, ship an explicit discovery link and exact-ID entry as the initial alternative.
- [x] Display permitted human context alongside the selected ID. Preserve exact-circle and parent-containment requirements. Clear dependent selections and pagination when scope changes.
- [x] Correct cursor-based continuation: enable Next from a valid continuation cursor even when the total is unknown. Keep offset-based logic for offset-only results, and distinguish unknown totals from exhausted results.
- [x] Separate local saved views from team-shared views in headings, help text, and save feedback. Explain what is shared without implying that sharing grants record access.
- [x] Add distinct loading, empty, error, and retry states for the shared-view library. Preserve account/role scoping and existing export limits.

**Primary files:** `App.tsx`; `pages/admin/DataWorkspace.tsx` and its subcomponents; `admin/useData.ts`; `admin/SavedViewsPanel.tsx`; relevant domain page components; shared DTOs only if needed for a deliberately scoped presentation contract.

#### Acceptance and tests

All five live routes retain domain-specific task language and show only allowed fields/actions. An operator has a documented path to find and verify a scope ID. Invalid, foreign, missing, and permission-denied scopes remain appropriately restricted; broad private metadata is not exposed. Tests cover unknown total plus cursor, known total without cursor, exhausted results, empty pages, and scope/filter resets. A delayed shared-view request displays loading rather than a definitive empty library; failures offer retry. Switching accounts or roles clears stale view and record context.

Use mocked authorized responses or isolated synthetic fixtures for these checks. A metadata-only Data & schema demo remains metadata-only. Real API/schema additions, if required, are a separately identified dependency—not an automatic production migration.

**Audit coverage:** Findings 5 and 6; saved-view and pagination follow-ups. **Dependencies:** Phase 2 review/availability contracts; Phase 1 shared styles. Integrate the five routes incrementally within this phase to avoid a large, untestable replacement.

### [x] DESIGN-P4 — Moderation-first Overview with honest availability

**Outcome:** The landing page tells an operator what needs attention before emphasizing community activity.

#### Implementation

- [x] Place a compact “Needs attention” section before the large activity chart. Prioritize unresolved high-priority reports and aging work when those records are legitimately available.
- [x] Show a clear review link for each permitted item and an explicit route into the relevant scoped queue.
- [x] Retain the existing aging signal and distinguish “no work” from “queue unavailable,” “not loaded,” or “outside this scope.”
- [x] Reduce the prominence of headline metrics and move the larger activity visualization lower down or primarily into Analytics.
- [x] Keep honest metric meanings, source freshness, and accessible chart-data tables.
- [x] Preserve the current live Overview’s data boundary. If its existing summary contract cannot supply authorized actionable records, show availability text and a scoped queue entry—not invented counts or an unscoped cross-circle feed.

**Primary files:** `pages/admin/Dashboard.tsx`; `ModerationTrend.tsx`; `SystemPostureStrip.tsx` where layout is affected; `styles/shell.css` and `dashboard.css`.

#### Acceptance and tests

With populated demo or authorized synthetic data, specific work and a review entry are visible before the large chart at 1440×1000 and 1024×768. Priority and age ordering are deterministic. Empty, unready, error, and permission-limited cases do not falsely imply a healthy empty queue. Review links retain the correct permitted record/scope. Analytics and chart disclosures remain usable.

**Audit coverage:** Finding 3. **Dependencies:** Phase 1; Phase 3 route/context behavior for final integration. The layout can be prototyped earlier using existing demo data.

### [x] DESIGN-P5 — Mobile search, filters, and accessible review flow

**Outcome:** Operators reach records and review controls sooner without losing context or accessibility.

#### Implementation

- [x] Replace the exposed narrow global-search input on phones with a labeled search button opening a full-width search field. Preserve keyboard access and focus restoration; keep live section search distinct from local authorized record search.
- [x] Collapse secondary report filters behind a labeled control with an active-filter count. Keep common filters discoverable, selected state visible, and Reset filters available.
- [x] Shorten repeated demo explanations while retaining an unmistakable mode indicator and a route to fuller details.
- [x] Retain labeled stacked records. Make any remaining horizontally scrolling filter strip visibly discoverable or replace it with a layout that fits narrow widths.
- [x] Compact secondary report-review metadata and provide a stable action area where appropriate. Keep the target and consequences visible near the decision; never cover content, focused controls, or the on-screen keyboard.
- [x] Apply the same scope-selection, shared-state, and draft-protection behavior on mobile as on desktop.

**Primary files:** `App.tsx`; `admin/GlobalSearch.tsx`; relevant report/workspace components; `styles/workspace.css`, `operations.css`, and `design-audit.css`.

#### Acceptance and tests

At 390×844, the initial Reports view shows its first record and a review entry sooner than the audit baseline. At 320px, every filter and action remains discoverable and operable. Search no longer forces a short page title to be truncated merely to keep its input exposed. Test the report editor with keyboard open, long content, validation errors, and dirty-draft dismissal. Aim for 44px touch targets on important mobile controls while evaluating WCAG AA’s separate 24px minimum and exceptions accurately. Non-excepted content reflows without unnecessary two-dimensional scrolling.

**Audit coverage:** Finding 8. **Dependencies:** Phases 1–4 for final acceptance, so the mobile pass refines the new workflows rather than polishing layouts that will be replaced.

### [x] DESIGN-P6 — Integrated regression, evidence, and source delivery

**Outcome:** A verified design improvement with explicit remaining limitations—not a screenshot-only completion claim.

#### Implementation and release checks

- [x] Re-run `pnpm check:all`, `pnpm test:all`, `pnpm format:check`, and `pnpm build` against the integrated source. Add targeted UI/contract tests alongside existing suites.
- [x] Exercise the 11 routes at representative desktop and narrow widths in both themes. Use populated, empty, loading, failed, unready, and permission-limited cases where applicable.
- [x] Verify keyboard navigation, dialog focus/restore behavior, search, diagnostic navigation, validation announcements, and dirty-draft handling.
- [x] Test the existing owner/admin/moderator/analyst differences and source-circle authority independently. A console role must not imply native membership or platform authority.
- [x] Capture before/after screenshots for dark Overview, moderation-first Overview, phone Reports, final confirmation, and scoped-selection entry. Record measured contrast for the affected pairs.
- [x] Review cross-component integration once, fix confirmed regressions, and rerun affected checks rather than repeating broad audits indefinitely.
- [x] Record the exact final source commit/tree, commands and outcomes, resolved findings, and any blocked requirements.
- [x] Save changes through the repository’s authorized workflow. Keep commit, push, CI, deployment, and production activation separate; do not claim any action without its actual receipt and results.

#### Completion gate

Every checklist item is either implemented with evidence or explicitly blocked with a named dependency and a smallest safe alternative. Visual and synthetic tests establish design/source behavior, not production activation. If authenticated live validation is unavailable, retain it as an open verification item. This plan does not authorize live migrations, new production data, deployment, or expansion of source permissions.

**Dependencies:** All implementation phases. Tests are added during each phase; this is their integrated completion gate, not the first time testing begins.

### Six-phase implementation evidence and verification boundaries

All six approved design outcomes are implemented. Final credential-free check:all, test:all, format:check and build passed on 5 December 2026; Vitest: 1,038 tests in 116 files, plus all existing Python suites. The single integration review identified INT-01–04; owned retry/context generations, source-authority disposal and controlled/guarded report drafts resolve them with 89 new acceptance tests. Existing native DTOs, server/SQL, permissions and production data remain unchanged.

Rendered evidence: 54 route/theme/viewport captures, with no page-level horizontal overflow or uncaught browser errors. First phone Reports review moved from y=621.97 to 497.48. Dark metric/guide/disclosure contrasts are 14.21:1, 12.72:1 and 12.72:1. Mobile search and report filters retain keyboard/focus and reset behavior. Synthetic scope and native final-review captures show exact IDs and retained drafts without source mutations. Source/CI/checkpoint receipts are supplied in the task handoff separately from deployment.

**Open verification dependencies:** real authenticated operator/MFA and source-circle/platform-authority journeys require authorized test accounts and provider configuration; actual on-screen-keyboard behavior requires a physical device/browser. Isolated React/browser fixtures and reduced viewport checks are the safe alternatives completed here, not proof of those live/device outcomes. No deployment or production activation occurred. Rich private discovery has no permitted frontend endpoint; exact-ID entry plus public discovery is shipped. Team rename has no existing API; local rename is explicit and team rename remains unavailable, not fabricated. Historical release gates above remain open.
