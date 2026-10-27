# Circles Admin

A standalone React/TypeScript console for the Circles mobile app, with a separate web origin, server, provisioned operator identity and MFA. It retains the coral/porcelain brand and never impersonates consumers or changes the mobile application.

## Setup and maintenance

Use Node.js 22 and pinned pnpm 10.34.5:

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

The production inventory targets accepted app **`199224560485407047832dea0d0a873cbabcd78e`**, tree **`26e8ea529beda7701ea9b8ccab84e1bf5b58f061`**. Fixture-only successor `878b8af` has the same 66 production-module and 15 source-SQL hashes. The [source re-pin receipt](docs/app-repin-1992245-20261027.md) distinguishes local tests, reported remote CI and operational gates.

The [app/admin parity report](docs/app-admin-parity.md) and [reviewed capability matrix](docs/app-capability-matrix.md) classify all **84 app capabilities, 27 table policies and eight approved native actions**. The selected Supabase `circles_app` model has 183 columns, eight enums, 95 constraints and 70 indexes. The alternative UUID `public` model is excluded. Ordinary identities are never linked by email or merged with operators.

`shared/mobile-schema.generated.ts`, `shared/parity-policy.ts` and the frozen source manifest define fields, roles, scoped projections, aggregates and protected boundaries. Structural metadata and explicitly approved RLS extensions are documented separately; intentional installed policy changes are not hidden as unexplained drift. Video duration/resolution/transcoding proposals are not enforced source limits.

## Demo and live operation

Demo is browser-local sample state, not a backend login bypass. Suspension, verification, pause and reversible content statuses are demonstrations, not authoritative fields in the selected source model.

Live sign-in validates an application-bound durable session and an explicitly provisioned operator role. Supabase password/TOTP administration remains distinct from original Manus access and ordinary consumer identities. The runtime requires its own restricted PostgreSQL credential, never the schema-owner/mobile DSN or a client API key.

Live Overview/Analytics are source-free admin-local summaries. Users, Circles, Content, Reports and Live use readiness-gated Data Workspace projections and bounded historical search/pagination. Unscoped private-circle metadata and counts are excluded; selected-circle authority and membership-gated Home fields remain separate. Private direct messages/preferences, identity/session payloads, provenance and signaling stay denied or narrowly aggregate-only.

Eight named operations cover public profile correction, circle welcome/rules, pin/clear, pending member approval, member/moderator transition, protected membership removal, exact keep/remove moderation and source-platform-authorized force-end. They preserve current authority, numeric targets, parent containment, lock order, text semantics and immutable auditing. Operators are not automatically source moderators or platform administrators. Retired fabricated live statuses/report overlays return 410 without database writes.

Team/Audit use bounded pagination. Team provisions existing source identities, not invitations or consumer creation. Five live feature settings remain gated until a separately approved reader and opted-in app deployment are verified; `reportThreshold` is unimplemented.

## Enhancements and roadmap

The [six enhancements](docs/admin-enhancements.md) add bounded audit exports, account/role-scoped local saved views, sanitized schema diagnostics, self-session revocation and aggregate team posture, advisory exact-circle handoffs, and keyboard/focus/chart-data accessibility. Handoff storage and its boolean helper require separate approval; assignment never grants moderation authority.

[Phase 0/1 verification](docs/phase01/verification.md), [edge-case evidence](docs/phase01/edge-case-results.md) and the [Phase 2/3 backlog](docs/phase2-phase3-detailed-backlog.md) retain their respective scope and unresolved items. Maintenance does not silently implement deferred product/security work.

## Verification and production gates

Post-cleanup checks passed **347 tests across 46 files**, strict TypeScript/unused symbols, formatting and production build. The credential-stripped verifier also passed all disposable PostgreSQL security/native/runtime/executor boundary drills. This does not validate real provider accounts, native behavior or deployment.

```bash
node scripts/generate-app-parity-manifest.mjs --app <clean-pinned-app-checkout> --verify
python3 scripts/verify-app-parity.py --app <clean-pinned-app-checkout> --output <private-results-dir>
```

The owner-approved exact security bundle SHA256 **`db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`** was installed once on 27 October. See the [installation receipt](docs/approved-admin-installation-20261027.md), [production runbook](docs/production-activation.md) and [Supabase security guide](docs/supabase-admin-security.md). The bundle remains byte-identical after cleanup.

**The console is not yet connected:** its dedicated credential, first owner and real-session checks remain pending. Ordinary identity, optional handoff and the [mobile feature reader](docs/mobile-feature-reader-contract.md) remain separately uninstalled/unactivated. No production records, provider settings, account enrollment, app opt-ins, deployment or publication were changed by cleanup. Source coverage is not a live operational 100% claim.

## Structure

`client/src/admin/` owns REST requests and permission-safe UI; `client/src/pages/admin/` contains the three console workspaces. Minimal reusable components remain in `client/src/components/`. `shared/` defines DTOs, source schema/policies and capability mappings. `server/admin/` owns verified sessions, scoped authorization, data and native operations; `server/_core/` keeps active infrastructure and explicitly tested compatibility helpers. `integration/` contains reviewed SQL; `fixtures/` and `scripts/` provide local-only reproducible verification, never production test fixtures.

## Prepared database maintenance — not applied

The [read-only database audit](docs/database-audit-20261027/read-only-audit.md) and [trigger/index/policy details](docs/database-audit-20261027/trigger-index-policy-details.md) led to three [prepared successor SQL files](integration/prepared-maintenance-20261027/), with [execution notes](docs/database-audit-20261027/migration-notes.md) and an [exact-hash manifest](docs/database-audit-20261027/migration-manifest.json). They fix two invoker-helper search paths, propose four concurrent child FK indexes, and consolidate twelve exact duplicate policies. They are outside registered migrations and are **not applied**.

The index proposal changes the captured source inventory from 70 to 74 and currently fails the exact readiness contract. Accepted app/admin schema and backup/readiness coordination, PostgreSQL 17.11 rehearsal and separate exact-payload approval remain prerequisites. Concurrent index commands must be separate top-level autocommit statements, never an `apply_migration`/ORM transaction. Preserve the installed `db5ba7c…` bundle unchanged.

The complete [reusable audit/preparation skill](skills/supabase-readonly-audit/SKILL.md) includes privacy boundaries, safe catalog parsing, policy analysis, templates and 26 offline regression tests. The standalone credential-stripped fixture runner accepts no deployment DSN and writes evidence only to a new private directory outside the repository:

```bash
python3 -m unittest discover -s skills/supabase-readonly-audit/scripts -p test_tools.py -v
python3 scripts/rehearse-prepared-maintenance.py --output /tmp/circles-maintenance-evidence --postgres-bin /usr/lib/postgresql/17/bin
```

The original PostgreSQL 16.15/39-check receipt is historical evidence for the earlier draft bytes. Current executable drafts reject non-17 servers before DDL and pass the matching PostgreSQL 17.11/39-check maintenance rehearsal. The catalog checker explicitly distinguishes the legacy installed native contract, the uninstalled app-bound successor and four planned index gates—never live operational parity. Raw Supabase query envelopes, exact usage statistics, credentials and failed-attempt logs remain private and are not included in GitHub.

## Security remediation — source and prepared changes only

The [29-issue remediation receipt](docs/security-remediation-20261027.md) distinguishes source fixes, tested prepared SQL, decision-blocked items and unverified deployment gates. Browser-readable privileged bearer fallback is retired; logout clears local state immediately and never emits a late cookie deletion that can invalidate a newer login. Snapshot projections recheck the current durable operator/session tuple inside their transaction. Public allowed origins require HTTPS; explicit local loopback HTTP remains local-only. Production CSP and process-local auth admission bounds preserve embedded Preview.

The [new prepared security artifacts](integration/prepared-security-20261027/) include the application-bound native successor, one additional home-pin index candidate, guarded historical-constraint validation and a read-only publish-key preflight. They are outside automatic migrations and **not installed**. Current source requires the app-bound native signatures and deliberately reports native writes unready against the installed legacy signatures; no unsafe fallback is provided. Activating successor004 requires a controlled source/SQL release window and exact owner approval. The original four-index proposal is70→74; together with the optional home-pin index it is70→75, pending app/admin/backup contract coordination. Three admin FK candidates and the private transaction FK candidate remain owner/workload decisions, not automatic DDL. The98 unused-index notices do not authorize index deletion.

```bash
# POSTGRES_BIN must point to PostgreSQL17 binaries. Matching private libpq, if
# necessary, may be supplied through LD_LIBRARY_PATH for this subprocess only.
POSTGRES_BIN=/usr/lib/postgresql/17/bin python3 scripts/verify-enhancements.py /tmp/circles-security-verification
python3 scripts/verify-production-runtime.py --output /tmp/circles-production-smoke
node scripts/check-release-security.mjs
```

The full verifier requires the app-bound successor only inside its disposable fixture, strips provider/database credentials and rejects missing PostgreSQL17 instead of reporting skipped native checks as passed. The production smoke test starts a copied build with production-only dependencies and no database configuration; it is not Docker/UID or browser certification. Digest-pinned non-root Docker and a validation-only least-privileged GitHub workflow do not deploy or publish anything. HSTS requires separately reviewed `CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN`; no gateway, certificate, domain or runtime settings were changed by this task.
