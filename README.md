# Circles Admin

A standalone React/TypeScript administration console for the Circles mobile app, retaining its coral, porcelain and ring identity. It has a separate web origin, server and login identity and does not replace or modify the mobile app.

## Run

Use Node.js 22 and pinned pnpm 10.18.0:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Frontend and Express share port 3000. `pnpm check`, `pnpm test` and `pnpm build` require no production credential. Production uses `pnpm start` after building; Docker installs/builds the application and honors `PORT`.

## Selected Supabase model

Only the current **`circles_app`** model in project `vvclcsqletcxzoaayqzq` is administered. Actual metadata defines 27 tables, 183 columns, eight enums, 95 constraints and 70 indexes. The alternate `public`/`private` UUID model is excluded; identities are never merged or inferred.

`shared/mobile-schema.generated.ts` and `shared/parity-policy.ts` are the exact metadata/read-policy contract. `scripts/generate-mobile-contract.py` reproduces it and the disposable fixture from the saved metadata-only snapshot. All selected tables appear in Data & schema with explicit directory, scoped, aggregate-only or protected handling.

## Demo and live workspaces

The initial **Demo workspace** stores sample state only in the current browser. It is not a live login or a backend bypass. Its suspension, verification, pause and reversible content states are illustrative: those fields do not exist in the selected mobile schema.

Live mode validates the standalone Manus application/JWT identity, durable session and explicitly provisioned operator role. It requires a dedicated PostgreSQL credential and reviewed additive administrator migrations/routines. The source database owner credential, mobile signing secret, Supabase client API keys and legacy MySQL `DATABASE_URL` are not the runtime connection path.

A console operator is not automatically a circle owner/moderator. Native circle controls require actual current source membership; force-end requires an approved source-platform administrator. Public-profile support corrections cannot change private onboarding, auth fields or managed media ownership.

## Console areas

Overview and Retained-record analytics show bounded retained-record counts over 90 days, not event history or DAU. In live mode Users, Circles, Content, Reports and Live open the server-paginated source workspace, rather than searching only an old 100-row snapshot. All 27 structures/relationships remain available in Data & schema. Team provisions known linked identities; it does not claim to send invitations. Settings persists administrator configuration separately from mobile enforcement. Audit history is immutable.

Eight named native operations provide profile correction; welcome/rules editing; pin/clear; pending-member approval; owner-approved member/moderator transitions; protected membership removal; exact keep/remove moderation; and source stream force-end. They recheck session/role/resource authority in serialized transactions with reasons and idempotency evidence. Removed native posts cannot be restored and source-owned dependent rows/pins are cleared atomically.

Private messages/conversations, auth fingerprints, signaling payloads, post/upload storage locators, private preferences and account relationship histories are not general browsing/export fields. Raw report reasons require source-circle moderation authority; reporter identity remains behind a boolean authorization helper. Account/role changes clear local detail/request state.

## Activation and evidence

Read `docs/mobile-schema-parity.md` and `docs/production-activation.md`. Migrations are not automatically applied. The runtime credential is currently absent and production still has zero `circles_admin` tables. No production records were inspected or modified. Source mobile repository `3992f685ecf3863de1e2c589a12cd32de5cad282` was read-only.

TypeScript, **238 unit/DOM/rendering/HTTP tests** and the production build pass. With PostgreSQL 16 tooling, `bash scripts/rehearse-admin.sh` runs **12 control-plane, 14 native and 11 Auth/RLS checks** in a UTF-8 disposable Unix-socket cluster, under the verified non-superuser owner capability shape. It includes all selected structures, inspected message authorization and synthetic rows only, then cleans up. The optional separately prepared reader adds three checks. This is not real-account/Supabase PostgreSQL 17 or mobile-device validation.

The source explorer supports bounded historical paging/search. Overview snapshots remain at most 100 records per directory, 20 memberships per circle and 200 audit entries; 90-day analytics and platform totals are separate aggregates. Protected/system tables are not CRUD consoles. Full live parity remains pending approved production activation and real-account verification.

## Structure

`client/src/admin/` owns demo/live requests and helpers; `client/src/pages/admin/` owns dashboards, operations and the data/schema workspace. `shared/` defines bounded admin/native contracts and captured source structure. `server/admin/` owns auth, permissions, persistence, exact readiness and named native routes. `integration/` contains additive SQL and optional desired-state consumer adapters. `fixtures/` and `scripts/` own isolated rehearsals. `client/public/manus-routes.json` declares all 11 page routes.

## Supabase administrator security update

The panel prepares separate Supabase password/TOTP sign-in with server-verified tokens, owner-approved Auth UUID/operator links and durable provider-session revocation. Original Manus/mobile identities remain unchanged. See [Supabase security](docs/supabase-admin-security.md) and the reviewed transaction bundle in `integration/circles-admin-security-install.sql`; none is applied automatically.

Snapshot directories are role-projected; named force-ending follows the mobile lease-before-stream lock order. Live Team/Audit directories use bounded server pagination. Analytics describe retained records, not event history or DAU. Branding settings remain editable, but five feature controls stay read-only until a separately approved app consumer is verified ready; `reportThreshold` is unimplemented.

The separately prepared [mobile reader contract](docs/mobile-feature-reader-contract.md) contains exactly five validated keys and a shared settings-row lock. Its SQL is excluded from the security installation. Source preparation and offline tests are not live provisioning or application activation.

## High-priority audit fixes

The focused [remediation review](docs/high-priority-remediation.md) explains the original token-renewal/executor-role reproductions, same-token durable restoration, strict executor sealing and patched non-inflating request parsing. All 18 audited formatting failures are corrected. Prepared SQL is not applied automatically, and older installation approvals do not authorize the regenerated bundle. Other audit findings are outside this focused fix.

## Six operator enhancements

The console adds bounded review-period audit exports, browser-local role/account-scoped saved views, typed schema-drift guidance, self-only session revocation plus privileged aggregate team posture, exact-circle advisory review handoffs, and keyboard/focus/chart-data accessibility improvements. See [behavior and installation boundaries](docs/admin-enhancements.md), [feature integration contracts](docs/enhancements/), and the [independent review follow-up](docs/enhancements/review-resolution.md).

Review handoffs require separately approved `0004_admin_review_handoffs.sql` storage plus its boolean-only case eligibility predicate. This migration is **prepared, not installed** in Supabase. It grants no raw case-subject column access and adds no native-executor callable. Existing production approval, real-provider/device proof and unrelated P1 audit-fix gates remain open. Source checks are reproducible with `python3 scripts/verify-enhancements.py <private-output-dir>`; final verification records their precise results.

Final enhancement evidence: [verification report](docs/enhancements/verification.md).

## Phase 0/1 security and correctness fixes

Source-ready fixes and local test evidence are documented in [Phase 0/1 verification](docs/phase01/verification.md), the [four edge-case results](docs/phase01/edge-case-results.md), and the [detailed Phase 2/3 backlog](docs/phase2-phase3-detailed-backlog.md). The changed atomic security bundle adds runtime/first-owner sealing and scoped-read authority, but remains prepared-only; no live SQL/account/provider/feature deployment is implied.
