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
pnpm check          # Strict production-source TypeScript
pnpm check:tests    # Strict TypeScript for Vitest files
pnpm check:scripts  # Strict TypeScript for standalone rehearsal scripts
pnpm check:all      # Run every TypeScript check above
pnpm test           # Unit, HTTP, and DOM regression coverage
pnpm test:python    # Credential-free Python contract suites
pnpm test:all       # Run both JavaScript/TypeScript and Python test suites
pnpm format:check   # Supported Git-tracked and non-ignored new files
pnpm format         # Format that same safe file set
pnpm build          # Production frontend and server build
```

Formatting excludes dependencies/build output, environment files, symlinks, platform-generated files and immutable SQL/captured schema evidence. The [cleanup receipt](docs/archive/codebase-cleanup-20261027.md) records the removed unreachable starters and unused packages; intentional platform/auth compatibility helpers and all meaningful regression tests remain.

## Current app and database contracts

The production inventory targets accepted app **`db15a9a3531ce3d7c126085b838f9d8607e4ae5c`**, tree **`d4e523ca72f70657ab19090a90a55c33c6e31511`**. The inventory is 85 capabilities and 70 production modules. The selected `circles_app` contract is 183 columns, eight enums, 95 constraints and 74 indexes.

The source inventory and later installation statuses were imported from the Cursor branch during the source-only merge. References below to later installed readers, handoffs, identity tables or credentials describe that branch's historical reports, not fresh catalog or deployment verification by this merge. No incoming SQL was executed.

The [Cursor merge receipt](docs/archive/cursor-admin-merge-20261027.md) records the five conflict resolutions, retained security fixes, 402-test verification, and source-only database boundaries.

The [app/admin parity report](docs/app-admin-parity.md) and [reviewed capability matrix](docs/app-capability-matrix.md) classify all **85 app capabilities, 27 table policies and eight approved native actions**. The alternative UUID `public` model is excluded. Ordinary identities are never linked by email or merged with operators.

`shared/mobile-schema.generated.ts`, `shared/parity-policy.ts` and the frozen source manifest define fields, roles, scoped projections, aggregates and protected boundaries. Structural metadata and explicitly approved RLS extensions are documented separately; intentional installed policy changes are not hidden as unexplained drift. Video duration/resolution/transcoding proposals are not enforced source limits.

## Demo and live operation

Demo is browser-local sample state, not a backend login bypass. Suspension, verification, pause and reversible content statuses are demonstrations, not authoritative fields in the selected source model.

Live sign-in validates an application-bound durable session and an explicitly provisioned operator role. Supabase password/TOTP administration remains distinct from original Manus access and ordinary consumer identities. The runtime requires its own restricted PostgreSQL credential, never the schema-owner/mobile DSN or a client API key.

Live Overview/Analytics are source-free admin-local summaries. Users, Circles, Content, Reports and Live use readiness-gated Data Workspace projections and bounded historical search/pagination. Unscoped private-circle metadata and counts are excluded; selected-circle authority and membership-gated Home fields remain separate. Private direct messages/preferences, identity/session payloads, provenance and signaling stay denied or narrowly aggregate-only.

Eight named operations cover public profile correction, circle welcome/rules, pin/clear, pending member approval, member/moderator transition, protected membership removal, exact keep/remove moderation and source-platform-authorized force-end. They preserve current authority, numeric targets, parent containment, lock order, text semantics and immutable auditing. Operators are not automatically source moderators or platform administrators. Retired fabricated live statuses/report overlays return 410 without database writes.

Team/Audit use bounded pagination. Team provisions existing source identities, not invitations or consumer creation. The five live feature settings are always rejected by this console (there is no enforcement flag; the former `CIRCLES_ADMIN_ENFORCEMENT_READY` setting was removed because it never enabled anything), and the app reads the installed reader only when `CIRCLES_PLATFORM_SETTINGS_ENABLED=true`. `reportThreshold` is unimplemented.

## Runtime hardening and configuration

Hardening is fail-closed: a process is **production-like** unless `NODE_ENV` is exactly `development` or `test` (case-insensitive). A missing or misspelled value therefore keeps every protection on.

| Setting                             | Default                              | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Content Security Policy             | on when production-like              | Off only for an explicit `development`/`test`.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `CIRCLES_ADMIN_FRAME_ANCESTORS`     | `'none'` (+ `X-Frame-Options: DENY`) | `'self'` and/or exact HTTPS origins.                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `CIRCLES_ADMIN_PREVIEW_EMBED=true`  | off                                  | Hosted cross-site Preview only: `frame-ancestors *` and `SameSite=None`.                                                                                                                                                                                                                                                                                                                                                                                                           |
| `CIRCLES_ADMIN_COOKIE_SAMESITE`     | `lax`                                | `lax` or `strict`; `none` is honoured only with Preview embedding.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Loopback frontend origins           | refused when production-like         | Allowed only for `development`/`test`.                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Manus OAuth (`/api/oauth/callback`) | refused when production-like         | It skips the Supabase second factor. Break-glass: `CIRCLES_ADMIN_ALLOW_MANUS_OAUTH=true`.                                                                                                                                                                                                                                                                                                                                                                                          |
| `CIRCLES_ADMIN_TRUSTED_PROXY`       | unset                                | Unset, `false` or `0` = no proxy is trusted. `true` = one trusted reverse proxy; an integer 1-5 = that many trusted hops. Sign-in rate limits then key on the rightmost trusted `X-Forwarded-For` hop; leftmost entries are never trusted. Without it, all visitors behind a proxy share the proxy's address. **Any other value (for example `6`, `yes`, `2.5`) stops the server at startup** and the log names this setting, so a typo can never silently disable proxy handling. |
| `MANUS_JWT_SECRET`                  | required                             | At least 32 bytes; shorter secrets are refused at startup and at signing time.                                                                                                                                                                                                                                                                                                                                                                                                     |

HSTS is sent only when `CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN` is an allowlisted HTTPS origin. It is plain `max-age=31536000`; `includeSubDomains` and `preload` are deliberately not sent because they affect every sibling host and are hard to reverse. Add them at the edge only once the whole domain is HTTPS-only.

## Enhancements and roadmap

The [six enhancements](docs/admin-enhancements.md) add bounded audit exports, account/role-scoped local saved views, sanitized schema diagnostics, self-session revocation and aggregate team posture, advisory exact-circle handoffs, and keyboard/focus/chart-data accessibility. The incoming branch reports `circles_admin.review_handoffs` installed; this merge did not verify it. Assignment never grants moderation authority.

[Phase 0/1 verification](docs/archive/phase01/verification.md), [edge-case evidence](docs/archive/phase01/edge-case-results.md) and the [Phase 2/3 backlog](docs/archive/phase2-phase3-detailed-backlog.md) retain their respective scope and unresolved items. Maintenance does not silently implement deferred product/security work.

## Verification and production gates

The [cleanup receipt](docs/archive/codebase-cleanup-20261027.md) records **347 tests across 46 files**, strict TypeScript/unused symbols, formatting and production build, plus the disposable PostgreSQL security drills from that pass. Use current `pnpm test:all` for the complete credential-free regression suite, or `pnpm test` for Vitest only. Those checks do not validate real provider accounts, native behavior or deployment.

GitHub Security validation runs for pull requests targeting `main`, pushes to `main`, manual dispatch, and `v*-rc.*` release-candidate tags. The tag convention produces validation evidence only; it does not publish an image, deploy the service, receive a runtime secret, or approve production activation.

```bash
node scripts/generate-app-parity-manifest.mjs --app <clean-pinned-app-checkout> --verify
python3 scripts/verify-app-parity.py --app <clean-pinned-app-checkout> --output <private-results-dir>
```

The owner-approved exact security bundle SHA256 **`db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`** was installed once on 27 October. See the [installation receipt](docs/archive/approved-admin-installation-20261027.md), [production runbook](docs/production-activation.md) and [Supabase security guide](docs/supabase-admin-security.md). The bundle remains byte-identical after cleanup.

**The console is not operationally certified.** The incoming historical records report a password for `circles_admin_runtime` and installation of `circles_identity.provider_links`, `circles_admin.review_handoffs`, and the [mobile feature reader](docs/mobile-feature-reader-contract.md), with no first owner, MFA session, or deployment. This merge did not verify or activate those conditions. `CIRCLES_ADMIN_DATABASE_URL` belongs outside this repository. Feature toggles stay locked, and `reportThreshold` is not enforced. Source coverage is not a live operational 100% claim.

## Structure

`client/src/admin/` owns REST requests and permission-safe UI; `client/src/pages/admin/` contains the three console workspaces (`Operations.tsx` dispatches to `operations/*Page.tsx`; `DataWorkspace.tsx` uses `data-workspace/*`). Minimal reusable components remain in `client/src/components/`. `shared/` defines DTOs, source schema/policies and capability mappings. `server/admin/` owns verified sessions, scoped authorization, data and native operations (routes are split into `routes-auth/read/write.ts`; the Data workspace service into `parity-input/guards/sql/source-status.ts`; every control-plane transaction goes through `transaction.ts` and every audit row through `audit-write.ts`); Teen/Adult age-space separation is described in [docs/age-space-separation.md](docs/age-space-separation.md); `server/_core/` keeps active infrastructure and explicitly tested compatibility helpers. `integration/` contains reviewed SQL (historical applied-live copies and old reports are in [docs/archive/](docs/archive/README.md); open work is in [TODO.md](TODO.md)); `fixtures/` and `scripts/` provide local-only reproducible verification, never production test fixtures.

## Prepared database maintenance

The [read-only database audit](docs/database-audit-20261027/read-only-audit.md) and [trigger/index/policy details](docs/database-audit-20261027/trigger-index-policy-details.md) led to three [prepared successor SQL files](integration/prepared-maintenance-20261027/), with [execution notes](docs/database-audit-20261027/migration-notes.md) and an [exact-hash manifest](docs/database-audit-20261027/migration-manifest.json). They fix two invoker-helper search paths, propose four concurrent child FK indexes, and consolidate twelve exact duplicate policies. Those draft files were **not** the payload that ran.

**Branch-reported historical installation record:** the incoming Cursor branch reports that later migrations covered the related search-path, duplicate-policy, and child-index outcomes under different names. Its saved statement copies are in `docs/archive/applied-live-20261027/`. This merge did not query a provider or independently verify that report, and it did not install anything. Do not execute either the prepared drafts or the imported statement copies again. The accepted source inventory expects the four child indexes (74 total); the branch report says its later indexes used ordinary `CREATE INDEX` on empty tables, while draft `002_high_priority_fk_indexes.sql` still uses `CREATE INDEX CONCURRENTLY`. Preserve the installed `db5ba7c…` bundle unchanged.

The complete [reusable audit/preparation skill](skills/supabase-readonly-audit/SKILL.md) includes privacy boundaries, safe catalog parsing, policy analysis, templates and 26 offline regression tests. The standalone credential-stripped fixture runner accepts no deployment DSN and writes evidence only to a new private directory outside the repository:

```bash
python3 -m unittest discover -s skills/supabase-readonly-audit/scripts -p test_tools.py -v
python3 scripts/rehearse-prepared-maintenance.py --output /tmp/circles-maintenance-evidence --postgres-bin /usr/lib/postgresql/17/bin
```

The original PostgreSQL 16.15/39-check receipt is historical evidence for the earlier draft bytes. Current executable drafts reject non-17 servers before DDL and pass the matching PostgreSQL 17.11/39-check maintenance rehearsal. The catalog checker explicitly distinguishes the legacy installed native contract from the uninstalled app-bound successor; the four child indexes now belong to the merged 74-index source contract, while their old unexpected-index gates remain historical evidence—never live operational parity. Raw Supabase query envelopes, exact usage statistics, credentials and failed-attempt logs remain private and are not included in GitHub.

The incoming branch also retains a historical PostgreSQL 16.15/39-check draft rehearsal and its old 70-index readiness result. That is branch-reported historical context, not a replacement for the local synthetic PostgreSQL 17.11 rehearsal above or fresh provider verification by this merge.

## Security remediation — source and prepared changes only

The [29-issue remediation receipt](docs/archive/security-remediation-20261027.md) distinguishes source fixes, tested prepared SQL, decision-blocked items and unverified deployment gates. Browser-readable privileged bearer fallback is retired; logout clears local state immediately and never emits a late cookie deletion that can invalidate a newer login. Snapshot projections recheck the current durable operator/session tuple inside their transaction. Public allowed origins require HTTPS; explicit local loopback HTTP remains local-only. Production CSP and process-local auth admission bounds preserve embedded Preview.

The [new prepared security artifacts](integration/prepared-security-20261027/) include the application-bound native successor, one additional home-pin index candidate, guarded historical-constraint validation and a read-only publish-key preflight. They are outside automatic migrations and **not installed**. Current source requires the app-bound native signatures and deliberately reports native writes unready against the installed legacy signatures; no unsafe fallback is provided. Activating successor004 requires a controlled source/SQL release window and exact owner approval. The original four-index proposal is70→74; together with the optional home-pin index it is70→75, pending app/admin/backup contract coordination. Three admin FK candidates and the private transaction FK candidate remain owner/workload decisions, not automatic DDL. The98 unused-index notices do not authorize index deletion.

```bash
# POSTGRES_BIN must point to PostgreSQL17 binaries. Matching private libpq, if
# necessary, may be supplied through LD_LIBRARY_PATH for this subprocess only.
POSTGRES_BIN=/usr/lib/postgresql/17/bin python3 scripts/verify-enhancements.py /tmp/circles-security-verification
python3 scripts/verify-production-runtime.py --output /tmp/circles-production-smoke
node scripts/check-release-security.mjs
```

The full verifier requires the app-bound successor only inside its disposable fixture, strips provider/database credentials and rejects missing PostgreSQL17 instead of reporting skipped native checks as passed. The production smoke test starts a copied build with production-only dependencies and no database configuration; it is not Docker/UID or browser certification. Digest-pinned non-root Docker and a validation-only least-privileged GitHub workflow do not deploy or publish anything. HSTS requires separately reviewed `CIRCLES_ADMIN_PUBLIC_HTTPS_ORIGIN`; no gateway, certificate, domain or runtime settings were changed by this task.
