# Circles Admin

A standalone React/TypeScript console for the Circles mobile app, with a separate web origin, server, provisioned operator identity and MFA. It retains the coral/porcelain brand and never impersonates consumers or changes the mobile application.

## Setup and maintenance

Use Node.js 22 and pinned pnpm 10.18.0:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Frontend and Express share port 3000. Production uses `pnpm build` followed by `pnpm start`; Docker honors `PORT`. The static route manifest declares 11 page routes.

```bash
pnpm check         # Strict TypeScript, including unused locals and parameters
pnpm test          # Unit, HTTP and DOM regression coverage
pnpm format:check  # Supported Git-tracked and non-ignored new files
pnpm format        # Format that same safe file set
pnpm build         # Production frontend and server build
```

Formatting excludes dependencies/build output, environment files, symlinks, platform-generated files and immutable SQL/captured schema evidence. The [cleanup receipt](docs/codebase-cleanup-20261027.md) records the removed unreachable starters and unused packages; intentional platform/auth compatibility helpers and all meaningful regression tests remain.

## Current app and database contracts

The production inventory targets accepted app **`db15a9a3531ce3d7c126085b838f9d8607e4ae5c`**, tree **`d4e523ca72f70657ab19090a90a55c33c6e31511`**. The inventory is 85 capabilities and 70 production modules. The selected `circles_app` contract is 183 columns, eight enums, 95 constraints and 74 indexes.

The [app/admin parity report](docs/app-admin-parity.md) and [reviewed capability matrix](docs/app-capability-matrix.md) classify all **85 app capabilities, 27 table policies and eight approved native actions**. The alternative UUID `public` model is excluded. Ordinary identities are never linked by email or merged with operators.

`shared/mobile-schema.generated.ts`, `shared/parity-policy.ts` and the frozen source manifest define fields, roles, scoped projections, aggregates and protected boundaries. Structural metadata and explicitly approved RLS extensions are documented separately; intentional installed policy changes are not hidden as unexplained drift. Video duration/resolution/transcoding proposals are not enforced source limits.

## Demo and live operation

Demo is browser-local sample state, not a backend login bypass. Suspension, verification, pause and reversible content statuses are demonstrations, not authoritative fields in the selected source model.

Live sign-in validates an application-bound durable session and an explicitly provisioned operator role. Supabase password/TOTP administration remains distinct from original Manus access and ordinary consumer identities. The runtime requires its own restricted PostgreSQL credential, never the schema-owner/mobile DSN or a client API key.

Live Overview/Analytics are source-free admin-local summaries. Users, Circles, Content, Reports and Live use readiness-gated Data Workspace projections and bounded historical search/pagination. Unscoped private-circle metadata and counts are excluded; selected-circle authority and membership-gated Home fields remain separate. Private direct messages/preferences, identity/session payloads, provenance and signaling stay denied or narrowly aggregate-only.

Eight named operations cover public profile correction, circle welcome/rules, pin/clear, pending member approval, member/moderator transition, protected membership removal, exact keep/remove moderation and source-platform-authorized force-end. They preserve current authority, numeric targets, parent containment, lock order, text semantics and immutable auditing. Operators are not automatically source moderators or platform administrators. Retired fabricated live statuses/report overlays return 410 without database writes.

Team/Audit use bounded pagination. Team provisions existing source identities, not invitations or consumer creation. The five live feature settings stay rejected until `CIRCLES_ADMIN_ENFORCEMENT_READY=true`, and the app reads the installed reader only when `CIRCLES_PLATFORM_SETTINGS_ENABLED=true`. `reportThreshold` is unimplemented.

## Enhancements and roadmap

The [six enhancements](docs/admin-enhancements.md) add bounded audit exports, account/role-scoped local saved views, sanitized schema diagnostics, self-session revocation and aggregate team posture, advisory exact-circle handoffs, and keyboard/focus/chart-data accessibility. `circles_admin.review_handoffs` is installed. Assignment never grants moderation authority.

[Phase 0/1 verification](docs/phase01/verification.md), [edge-case evidence](docs/phase01/edge-case-results.md) and the [Phase 2/3 backlog](docs/phase2-phase3-detailed-backlog.md) retain their respective scope and unresolved items. Maintenance does not silently implement deferred product/security work.

## Verification and production gates

The [cleanup receipt](docs/codebase-cleanup-20261027.md) records **347 tests across 46 files**, strict TypeScript/unused symbols, formatting and production build, plus the disposable PostgreSQL security drills from that pass. Current `pnpm test` is the suite to rerun. Those checks do not validate real provider accounts, native behavior or deployment.

```bash
node scripts/generate-app-parity-manifest.mjs --app <clean-pinned-app-checkout> --verify
python3 scripts/verify-app-parity.py --app <clean-pinned-app-checkout> --output <private-results-dir>
```

The owner-approved exact security bundle SHA256 **`db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`** was installed once on 27 October. See the [installation receipt](docs/approved-admin-installation-20261027.md), [production runbook](docs/production-activation.md) and [Supabase security guide](docs/supabase-admin-security.md). The bundle remains byte-identical after cleanup.

**The console is not yet operated.** `circles_admin_runtime` has a password, and `CIRCLES_ADMIN_DATABASE_URL` remains a deployment secret outside this repository. There is still no first owner, MFA session, or deployment. `circles_identity.provider_links`, `circles_admin.review_handoffs`, and the [mobile feature reader](docs/mobile-feature-reader-contract.md) are installed. Feature toggles stay locked, and `reportThreshold` is not enforced. Source coverage is not a live operational 100% claim.

## Structure

`client/src/admin/` owns REST requests and permission-safe UI; `client/src/pages/admin/` contains the three console workspaces. Minimal reusable components remain in `client/src/components/`. `shared/` defines DTOs, source schema/policies and capability mappings. `server/admin/` owns verified sessions, scoped authorization, data and native operations; `server/_core/` keeps active infrastructure and explicitly tested compatibility helpers. `integration/` contains reviewed SQL; `fixtures/` and `scripts/` provide local-only reproducible verification, never production test fixtures.

## Prepared database maintenance

The [read-only database audit](docs/database-audit-20261027/read-only-audit.md) and [trigger/index/policy details](docs/database-audit-20261027/trigger-index-policy-details.md) led to three [prepared successor SQL files](integration/prepared-maintenance-20261027/), with [execution notes](docs/database-audit-20261027/migration-notes.md) and an [exact-hash manifest](docs/database-audit-20261027/migration-manifest.json). They fix two invoker-helper search paths, propose four concurrent child FK indexes, and consolidate twelve exact duplicate policies. Those draft files were **not** the payload that ran.

Later live migrations covered the same search-path, duplicate-policy, and child-index outcomes under different names. Statement copies that were saved are in `integration/applied-live-20261027/`. Do not execute either set again. The selected contract now includes the four child indexes (74 total). Draft `002_high_priority_fk_indexes.sql` still uses `CREATE INDEX CONCURRENTLY`; the live indexes were ordinary `CREATE INDEX` statements on empty tables. Preserve the installed `db5ba7c…` bundle unchanged.

The complete [reusable audit/preparation skill](skills/supabase-readonly-audit/SKILL.md) includes privacy boundaries, safe catalog parsing, policy analysis, templates and 26 offline regression tests. The standalone credential-stripped fixture runner accepts no deployment DSN and writes evidence only to a new private directory outside the repository:

```bash
python3 -m unittest discover -s skills/supabase-readonly-audit/scripts -p test_tools.py -v
python3 scripts/rehearse-prepared-maintenance.py --output /tmp/circles-maintenance-evidence --postgres-bin /usr/lib/postgresql/16/bin
```

The recorded PostgreSQL 16.15 rehearsal of those unapplied drafts passes 39 executed checks and confirms unchanged native/runtime boundaries. That rehearsal’s four-index readiness failure describes the old 70-index contract, not the current 74-index source. Raw Supabase query envelopes, exact usage statistics, credentials and failed-attempt logs remain private and are not included in GitHub.
