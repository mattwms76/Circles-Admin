# Circles Admin

The confirmed blueprint is the approved plan. The existing Circles coral (#ED604A), porcelain (#F9F8F5), charcoal (#242825), sage and ring brand are retained. This is a separate React web application with an Express API, not a change to the mobile app or its app identity. The optional managed Database power-up was not selected. Existing Circles PostgreSQL can be connected using a dedicated credential after an isolated migration rehearsal and explicit activation; no production records or schema are changed in this task.

- [x] Secure administrator sign-in, session handling, and role-based access control. Production requests validate Manus JWTs, application identity and expiry; administrator authorization is server-side and fails closed. Logout revokes durable admin sessions. Demo is an explicitly labeled client-only workspace, never an authentication bypass for live APIs.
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
- [ ] Platform checkpoint confirmation: canonical Git push was accepted, but no structured checkpoint receipt was returned; Version history confirmation remains unverified.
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
- [x] Supabase Auth sign-in with memory-only email/password and TOTP MFA; server verifies exact project token identity/issuer/audience/expiry/session and aal2 before issuance. Existing Manus authentication remains supported. No signup, user_metadata role trust, implicit email/account merging or first-login admin.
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

- [x] Review the exact token-renewal and executor-role reproductions against clean base `9bb9ae17ae09418ff8f921c75752824be8deb488`; preserve existing Manus and Supabase authentication, source authorization and separate mobile/admin identities.
- [x] Eliminate application-JWT renewal after durable logout or provider-link/session revocation. Bootstrap may restore only the same validated, current durable token, without inserting a session, extending expiry or converting a Supabase-bound identity to Manus. Reject undeclared external Preview assertions until a separate trusted contract exists; fresh sign-in remains through existing verified OAuth or Supabase MFA. Add positive and negative HTTP/session regressions.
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
- [ ] Integration and verification: one read-only integration review, credential-free full unit/DOM tests, TypeScript, affected formatting, production build and disposable PostgreSQL enhancement/auth/native drills; resolve confirmed seams, document evidence and save accepted source to the existing standalone GitHub repository. Retain live installation, real-provider/device and publication gates.
