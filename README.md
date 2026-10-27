# Circles Admin

A standalone React/TypeScript console for the Circles mobile app, with separate web origin, server, operator identity and MFA. It retains the coral/porcelain ring brand and does not impersonate consumers or alter the mobile application.

## Approved SQL installation milestone

On 27 October at 09:03 UTC, the owner-approved exact admin security bundle was installed into Supabase. Eight private tables have forced RLS; the actual native/runtime catalog checker reports zero issues. See the [installation receipt and approved policy deltas](docs/approved-admin-installation-20261027.md). **The console is not yet connected:** runtime credentials, first owner and real-session checks remain pending; identity, handoff and feature-reader additions remain uninstalled.

## Run

Use Node.js 22 and pinned pnpm 10.18.0:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Frontend and Express share port 3000. `pnpm check`, `pnpm test` and `pnpm build` need no production credential. Production uses `pnpm start` after building; Docker honors `PORT`. `client/public/manus-routes.json` declares the 11 page routes.

## Selected data model and parity

Only the current **`circles_app`** model in Supabase project `vvclcsqletcxzoaayqzq` is targeted: 27 tables, 183 columns, eight enums, 95 constraints and 70 indexes. The alternate UUID `public` model is excluded. Identities are never merged by email or inferred from roles.

The [app/admin/database parity report](docs/app-admin-parity.md), [reviewed capability matrix](docs/app-capability-matrix.md) and [executed verification](docs/parity-verification.md) record complete classification of 84 app API/transports, 27 table policies and eight approved native actions. All current selected field definitions and 227 enum/constraint/index/RLS definitions match captured metadata. This is not live operational 100% certification: administrator installation, credentials, enrollment and real-session/provider checks are pending.

`shared/mobile-schema.generated.ts` and `shared/parity-policy.ts` define fields, roles, scoped projections, aggregates and protected boundaries. The source manifest pins app `8b0197e` / code `85a84a8` and rejects unreviewed source/hash/mapping changes. Future video duration/resolution/transcoder proposals are not falsely treated as installed app limits.

## Demo and live workspaces

Demo is browser-local sample state, never a backend login bypass. Suspension, verification, pause and reversible content actions are demonstrations: those statuses are not authoritative fields in the selected source model.

Live sign-in validates an application-bound durable session and explicitly provisioned operator role. Supabase password/TOTP is a separate verified admin enrollment path; original Manus access and ordinary app identities remain distinct. Runtime uses a dedicated restricted PostgreSQL credential, not the database owner/mobile secret/client API key.

Live Overview/Analytics are source-free admin-local summaries; unavailable source metrics are not replaced with global user/reaction/report totals. Users, Circles, Content, Reports and Live use readiness-gated Data Workspace projections and server-bounded historical search/pagination. Source-private preferences, graph records, conversations/messages/receipts, identity/session payloads, uploads/provenance and signaling are denied or narrowly aggregate-only.

## Source operations and operator tools

Eight named operations provide public profile correction; circle welcome/rules; pin/clear; pending member approval; member/moderator transition; protected membership removal; exact keep/remove moderation; and source-platform-authorized force-end. They retain current session/provider/role/source membership authority, numeric targets, parent containment, lock order, source text semantics and immutable audit/replay. An operator is not automatically a source circle moderator or platform administrator.

Profile corrections do not edit media, onboarding or auth data. Moderation notes match optional 0–500 source code-point semantics; other native reasons remain nonblank. Removed posts are not restored. Legacy live report overlays and other invented status actions return 410 before auth/database/write; the obsolete reporter helper and grants are removed. Native live control preserves lease-first order even when the host lease is absent.

Team/Audit use bounded server pagination and immutable history. Team provisions existing source identities, not invitations or account creation. Features persist separately from app enforcement; the five live feature controls remain gated until a separately approved reader and opted-in deployment are ready. `reportThreshold` is unimplemented.

## Enhancements and phased fixes

The [six operator enhancements](docs/admin-enhancements.md) add bounded audit export, role/account-scoped browser saved views, sanitized schema diagnostics, self-session revocation/privileged aggregate team posture, exact-circle advisory handoffs, and keyboard/focus/chart-data accessibility. [Review follow-up](docs/enhancements/review-resolution.md) and [enhancement verification](docs/enhancements/verification.md) preserve their boundaries.

Handoffs need separately approved `0004_admin_review_handoffs.sql` storage and its boolean-only case predicate. No general case-subject access or native-executor callable is added. Current [Phase 0/1 verification](docs/phase01/verification.md), [edge-case results](docs/phase01/edge-case-results.md) and [Phase 2/3 backlog](docs/phase2-phase3-detailed-backlog.md) remain documented. Latest parity repairs supersede the saved-query semantic issues where explicitly stated; unrelated roadmap work is not silently complete.

## Verification and activation

Latest complete checks: **332 tests in 45 files**, TypeScript and production build pass. The combined local fixture has 79 executed checks, plus the standalone 12-assertion runtime boundary and executor sealing drills. These use PostgreSQL 16, synthetic data and a fresh Unix-socket cluster, not real accounts, Supabase production DML or mobile/native validation.

```bash
node scripts/generate-app-parity-manifest.mjs --app <clean-pinned-app-checkout> --verify
python3 scripts/verify-app-parity.py --app <clean-pinned-app-checkout> --output <private-results-dir>
```

Read [production activation](docs/production-activation.md) and [Supabase security](docs/supabase-admin-security.md). The [atomic security bundle](integration/circles-admin-security-install.sql) was installed once for approved hash `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`. Its runtime credential is still absent; administrator enrollment remains pending. First owner requires explicit schema-owner provisioning against an existing source identity. Optional handoff, ordinary email and [mobile five-key reader](docs/mobile-feature-reader-contract.md) installations/opt-ins remain separate. Only the explicitly approved admin SQL/defaults/RLS/role installation was performed. No source application records, providers/accounts, application opt-ins/deployment or publication changed.

The [high-priority remediation](docs/high-priority-remediation.md) preserves durable token revocation, executor sealing and patched non-inflating request parsing. Current SQL guards also protect retained runtime roles and owner bootstrap. All proof categories distinguish source changes, local fixtures, catalog-only inspection and actual deployment.

## Structure

`client/src/admin/` owns requests and permission-safe UI; `client/src/pages/admin/` owns console workspaces. `shared/` defines DTOs, source schema/policies and capability mappings. `server/admin/` owns verified sessions, scoped authorization, data, readiness and native operations. `integration/` contains prepared SQL; `fixtures/` and `scripts/` contain isolated/reproducible verification, never production test fixtures.

## Current accepted app contract

The source inventory is re-pinned to app199224560485407047832dea0d0a873cbabcd78e/tree26e8ea529beda7701ea9b8ccab84e1bf5b58f061, with84 reviewed capabilities,66 production-module hashes and15 unchanged sourceSQL hashes. [Accepted-source re-pin receipt](docs/app-repin-1992245-20261027.md) records340admin/19focusedapp passing tests and CI/activation boundaries. [Circle-directory privacy correction](docs/circle-directory-privacy-20261027.md) restricts unscoped metadata/counts to public circles without widening other approved exceptions. The installed db5ba7c SQL remains unchanged; runtime credential/owner/real-session checks are still pending.
