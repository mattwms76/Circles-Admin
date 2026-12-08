**Author:** Grok.

# Security remediation — 27 October 2026

**22 source findings are fixed and locally verified. Four database remedies are prepared and tested but uninstalled; the FK-index finding is partially prepared with owner-gated recommendations; two informational design/workload decisions remain open. All29 original IDs are accounted for. This is not an all29-live-fixed claim.**

## Verified source and local runtime

The integrated admin suite passed **388 tests in 51 files**. Frozen install, strict TypeScript/unused checks, Git-scoped formatting, production build and release-security policy checks pass. Fresh full and production dependency audits contain **zero advisories**, without a mute/allowlist or ignored install scripts.

The credential-stripped PostgreSQL17.11 fixture passed **83 source/security/native/enhancement checks**, **18 runtime-boundary checks**, and **8 executor-sealing checks**. The copied production-only dependency runtime passed **14 assertions**, starts without Vite/build plugins, serves eleven declared routes, preserves unauthenticated401 protection and emits the production CSP. That test is not Docker/non-root UID or real-browser certification.

The first full verifier retained one runtime-boundary failure because the old installed-signature fixture was compared with the successor-only source checker. Its corrected stage verifies the exact legacy seal and known successor-absence gates before applying004 only inside the requested PG17 fixture, then verifies zero successor/runtime issues. The repaired stage passes; other successful stages were reused, not relabeled as rerun. Initial fixture and integration failures remain private historical evidence.

Targeted independent integration review found no remaining source blocker in the reviewed seams. Its conditional limitations remain: exact-source remote CI/OCI, real browser/provider accounts, public TLS/edge headers, live migrations and enrollment are not certified by local source tests. The later completed production-only smoke and runtime-stage repair address its then-pending local gates.

## Prepared database and operational gates

Every executable prepared draft001–006 rejects non-PostgreSQL17 before persistent work. Final matching PG17.11 server/client fixtures passed39 maintenance,33 policy,18 index and17 historical-constraint assertions; a real PG16 fixture rejects all six executable drafts without persistent catalog changes.007 is read-only preflight, not primary-key DDL. No Supabase connection, live SQL, grants, roles, provider/account changes or deployment was made during remediation.

The immutable installer remains SHA256 `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5`. The accepted84-capability manifest, authority mapping and selected database snapshot remain byte-identical; the separate mobile source is unchanged. New source deliberately requires app-bound native signatures and does not accept the still-installed unbound native catalog as write-ready.004 therefore needs an exact owner-approved coordinated source/SQL release, not silent runtime activation.

Five selected-app FK indexes are proposed, not installed: the four earlier child indexes and the additional home-pin index. Their combined optional successor expectation is70→75; current app/admin/backup readiness remains70. Three admin FK candidates require measured workload/owner decisions, and the private transaction FK belongs to a separate owner. Twelve policy removals and eleven constraint validations require explicit successor expectation/maintenance/rollback approval. No historical production rows were inspected or repaired. The98 unused-index notices do not authorize deletion; publish-receipt key semantics require the publish owner.

Logout revokes only request-captured durable sessions and clears local UI immediately. Its responses intentionally do not delete the shared HttpOnly cookie, because a late old response could delete a newer login. A revoked cookie may remain physically present until expiry or replacement and is denied by server authentication; transport failure is visibly reported as unconfirmed revocation.

## Disposition of every original finding

### DEP-002 — Express resolves proxy-addr@2.0.7 affected by IPv4-mapped IPv6 trust-subnet spoofing

**Status:** `source_fixed`.

Express4.22.3 resolves patched proxy-addr2.0.8 without a major-version routing migration.

**Verified:** Resolved dependency graph and zero full/production audits; existing origin/route checks pass.

**Source:** `pnpm-workspace.yaml`, `pnpm-lock.yaml`.

### DEP-001 — Outdated Axios dependency root resolves 34 advisories across Axios and HTTP helpers

**Status:** `source_fixed`.

Axios1.21.0 with follow-redirects1.16.2 and form-data4.0.6 replaces affected HTTP resolutions.

**Verified:** Fresh full and production audits report zero advisory entries; regression/types/build pass.

**Source:** `package.json`, `pnpm-lock.yaml`.

### C-AUTH-001 — Plain HTTP allowed origin

**Status:** `source_fixed`.

Public allowed origins must be canonical HTTPS. Explicit loopback HTTP is local-only; public secure cross-site cookies are not downgraded from internal proxy transport.

**Verified:** HTTPS/HTTP allowlist, local-host and HSTS trust-config tests pass; no live origin/TLS configuration changed.

**Source:** `server/admin/config.ts`, `.env.example`.

### DEP-003 — Express resolves path-to-regexp@0.1.12 with a multi-parameter route ReDoS condition

**Status:** `source_fixed`.

Express resolves patched path-to-regexp0.1.13.

**Verified:** Fresh graph/audits and route regressions pass.

**Source:** `pnpm-lock.yaml`.

### DEP-005 — Drizzle ORM 0.44.6 is below the identifier-escaping SQL injection fix

**Status:** `source_fixed`.

Retained Drizzle ORM updated to0.45.4; no live schema generation or migration was performed.

**Verified:** Synthetic no-DB Drizzle Kit generation, fresh audits, strict TypeScript and build pass.

**Source:** `package.json`, `pnpm-lock.yaml`.

### DEP-006 — tRPC 11.6.0 remains below the Next App Router experimental caller fix

**Status:** `source_fixed`.

Retained tRPC compatibility dependency updated to11.19.0; active standalone REST behavior remains unchanged.

**Verified:** Fresh audits and regression/build checks pass; no Next App Router runtime claim.

**Source:** `package.json`, `pnpm-lock.yaml`.

### DEP-007 — Browser dashboard dependency chain includes lodash@4.17.21 through Recharts

**Status:** `source_fixed`.

Recharts2 remains behavior-compatible and its Lodash resolution is4.18.0.

**Verified:** Resolved graph, fresh audits and build pass; no Recharts3 migration.

**Source:** `pnpm-workspace.yaml`, `pnpm-lock.yaml`.

### DEP-008 — mysql2@3.15.1 is affected but no active MySQL client path was found

**Status:** `source_fixed`.

Retained mysql2 tooling updated to3.24.6; the admin runtime remains PostgreSQL-only.

**Verified:** Fresh audits, synthetic Drizzle tooling and build pass; no MySQL service used.

**Source:** `package.json`, `pnpm-lock.yaml`.

### DEP-009 — Zod 4.1.12 is below the constrained-array memory exhaustion fix

**Status:** `source_fixed`.

Zod updated to4.6.7 while retaining bounded input contracts.

**Verified:** Validation regressions, strict TypeScript and fresh audits pass.

**Source:** `package.json`, `pnpm-lock.yaml`.

### DEP-010 — nanoid@5.1.6 is vulnerable but is used only in the development Vite branch

**Status:** `source_fixed`.

Patched Nanoid5.1.16 and transitive3.3.20 replace the affected development resolutions.

**Verified:** Fresh graph/audits and build pass; no development service restart.

**Source:** `package.json`, `pnpm-lock.yaml`.

### DEP-011 — Development and build tooling retains vulnerable roots excluded from the production-only audit

**Status:** `source_fixed`.

Vitest4.1.12 and reviewed scoped build-tool overrides eliminate remaining scan findings; package manager is pinned to pnpm10.34.5.

**Verified:** Frozen install, full development-inclusive audit and production audit all pass with zero findings. No mute/allowlist or ignored install scripts.

**Source:** `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`.

### UI-01 — Browser-readable session-storage bearer compatibility path

**Status:** `source_fixed`.

Browser-readable privileged bearer fallback is removed; requests use the HttpOnly application cookie, and retired storage is scrubbed without reading or transmitting it.

**Verified:** DOM/storage regressions prove no Authorization fallback and early legacy-entry cleanup.

**Source:** `client/src/admin/useAdmin.ts`, `client/src/admin/SupabaseLogin.tsx`.

### UI-02 — Local logout cleanup waits for the network logout request to settle

**Status:** `source_fixed`.

Local data/cache and request epochs are cleared before bounded remote revocation. Late completions cannot restore prior data; neither active logout route nor retained tRPC emits a late session-cookie deletion.

**Verified:** Stalled/rejected/aborted logout, newer-login epochs and both active-route delayed success/failure cookie-jar tests pass. A revoked cookie may remain physically present but is denied server-side; transport failure is visibly unconfirmed.

**Source:** `client/src/admin/useAdmin.ts`, `server/admin/routes.ts`, `server/_core/oauth.ts`, `server/routers.ts`.

### DEP-004 — Express query parser resolves qs@6.13.0 despite the body-parser override resolving qs@6.16.1

**Status:** `source_fixed`.

Both Express query parsing and retained body-parser protections resolve qs6.16.1.

**Verified:** Fresh graph/audits and request-body/route regressions pass.

**Source:** `pnpm-workspace.yaml`, `pnpm-lock.yaml`.

### DEL-002 — Dockerfile does not establish a non-root runtime identity

**Status:** `source_fixed`.

Four-stage image source installs production-only dependencies and selects UID/GID10001 with owned dist/certificates. Development Vite/plugins load only within the development path.

**Verified:** Static image policy and14-check copied production-only runtime smoke pass. Actual Docker image construction/UID is still pending a Docker-capable CI runner.

**Source:** `Dockerfile`, `server/_core/vite.ts`, `scripts/verify-production-runtime.py`.

### DEL-003 — Network-reachable development collector buffers request bodies without a limit or admission control

**Status:** `source_fixed`.

Unused browser debug collector, HTML injection and unbounded log-ingest/file-write middleware are removed; required Vite/platform/Preview hooks remain.

**Verified:** In-process Vite plus clean temporary production-build regression passes; no collector asset is emitted.

**Source:** `vite.config.ts`, `client/public/admin-assets/debug-collector.js deleted`.

### DB-OPS-04 — Eleven selected source constraints remain NOT VALID

**Status:** `prepared_verified_not_applied`.

Prepared006 atomically validates exactly eleven named NOT VALID constraints only after exact metadata/owner guards; it never repairs or deletes rows.

**Verified:** Final PG17 matching-client17-check valid-history/future-write/invalid-history/rollback/definition-drift proof passes. Historical production conformance remains unknown; live validation changes convalidated expectations and needs coordinated approval.

**Source:** `integration/prepared-security-20261027/006_validate_source_constraints.sql`.

### C-AUTH-002 — No source-visible exchange rate control

**Status:** `source_fixed`.

Process-local auth admission bounds concurrency, socket-peer windows and memory. Forwarded IP headers are not trusted; provider work retains its lease until it settles after client disconnect.

**Verified:** Real local HTTP rejection, spoofed-header, disconnect/deferred-work, completion/error and map-cap tests pass; multi-instance WAF policy remains open.

**Source:** `server/_core/rate-limit.ts`, `server/_core/index.ts`, `server/admin/routes.ts`, `server/_core/oauth.ts`.

### AUTH-20261027-01 — Snapshot projection does not recheck durable session/role at its data boundary

**Status:** `source_fixed`.

Snapshot and Team/Audit projections lock and recheck the current exact operator/OpenID/fingerprint/app tuple, active status, expiry and revocation before projection; current database role controls redaction.

**Verified:** Real PG17 restricted-runtime7-check snapshot proof includes mixed tuple, revoked/foreign-app denial and serialized demotion. Trusted route fingerprint provenance and full PG17 source-runtime fixtures pass.

**Source:** `server/admin/service.ts`, `server/admin/control-pages.ts`, `server/admin/routes.ts`.

### X-UI-STACK-01 — Client error boundary renders raw exception stacks

**Status:** `source_fixed`.

Default error UI shows generic recovery copy and an opaque incident reference, not exception text/stack or automatic sensitive console logging.

**Verified:** Synthetic credential-like sentinel and raw stack/pre elements are absent in DOM/static-render tests.

**Source:** `client/src/components/ErrorBoundary.tsx`.

### X-EDGE-HEADERS-01 — Production HTTPS and browser response-security-header policy is not source-established and remains unverified at ingress

**Status:** `source_fixed`.

Versioned production nonce/self script CSP, nosniff, no-referrer and permissions policy are source-established. Only inline STYLE ATTRIBUTES are accommodated for React UI; script attributes/unsafe-eval remain blocked. Preview embedding remains allowed.

**Verified:** HTTP/React-markup tests and the actual copied production-only runtime smoke pass. HSTS needs separately trusted public HTTPS configuration; deployed edge/browser enforcement is not certified.

**Source:** `server/_core/http-security.ts`, `server/admin/config.ts`, `.env.example`.

### AUTH-20261027-02 — Native action recheck is not independently application-ID bound

**Status:** `prepared_verified_not_applied`.

Prepared004 binds all eight native actions plus read/replay helpers to the server-derived app ID, removes eleven old unbound overloads atomically and preserves sealed roles/ACLs/locks.

**Verified:** Real PG17 successor catalog passes with zero issues and own-app effects/foreign-app/revoked/expired/provider denials. Full integrated fixture loads the exact successor after immutable installer. Uninstalled live legacy catalog remains deliberately native-write-unready; no fallback.

**Source:** `integration/prepared-security-20261027/004_native_application_binding.sql`, `server/admin/parity-service.ts`, `server/admin/parity-capabilities.ts`.

### DB-RLS-01 — Two invoker trigger helpers lack a fixed function search path

**Status:** `prepared_verified_not_applied`.

Prepared001 fixes only the two invoker-helper search paths while preserving bodies, ownership, security, ACLs and trigger wiring.

**Verified:** Final PG17 matching-client39-check maintenance fixture includes path/body/rollback/replay/audit/timestamp behavior; real PG16 rejects before persistent changes.

**Source:** `integration/prepared-maintenance-20261027/001_admin_trigger_search_paths.sql`.

### DB-PERF-02 — Twelve exact duplicate permissive RLS-policy combinations remain installed

**Status:** `prepared_verified_not_applied`.

Prepared003 retires exactly twelve equivalent permissive policies, preserves canonical predicates/restrictive client denial/native seals and immutable audit, and fails on drift.

**Verified:** Final PG17 policy33-check and maintenance39-check rehearsals pass; predicate/collision/rollback/replay/version negatives pass. No live policy was removed.

**Source:** `integration/prepared-maintenance-20261027/003_consolidate_duplicate_rls.sql`.

### DB-PERF-03 — Nine foreign keys lack a covering child-side index

**Status:** `partially_prepared_owner_gated`.

Five of nine FK candidates have guarded prepared statements: existing messages/comments/reports/moderationCases four plus circles.pinnedPostId. Three admin candidates remain recommendations; private.store_transactions requires its separate owner. No index was installed.

**Verified:** Final PG17 matching-client18-check covering-index fixture and real PG16 version rejection pass. Combined optional selected-app expectation is70→75; current70-index app/admin/backup contract is unchanged. Individual concurrent commands require top-level autocommit.

**Source:** `integration/prepared-maintenance-20261027/002_high_priority_fk_indexes.sql`, `integration/prepared-security-20261027/005_remaining_fk_indexes.sql`, `docs/security-fk-indexes-20261027.md`.

### DEL-005 — Container base image is tag-pinned rather than digest-pinned

**Status:** `source_fixed`.

All four container stages use the verified official Node22-bookworm-slim multiarchitecture OCI digest, not a mutable tag alone.

**Verified:** Official registry digest/platform lookup and source policy checker pass; actual image build awaits CI.

**Source:** `Dockerfile`, `scripts/check-release-security.mjs`.

### DB-PERF-05 — Unused-index advisor notices lack sufficient workload context for removal

**Status:** `decision_blocked`.

Added bounded offline dependency/workload-aware index review. Primary/unique/FK/constraint/replica identity/ambiguous-stat objects are kept; no automatic DDL/drop/action is emitted.

**Verified:** Five synthetic offline tests pass. The historical98 zero-scan notices remain observation-window/workload/reviewer/rollback decisions, not indexes safe to delete.

**Source:** `scripts/review-unused-indexes.py`, `docs/security-unused-index-review-20261027.md`.

### DB-DESIGN-06 — Publish receipt table has no primary key but has validated business uniqueness

**Status:** `decision_blocked`.

Prepared007 is read-only catalog/aggregate preflight only. Existing publish-receipt business uniqueness does not justify inventing a surrogate key or changing another workflow owner’s consumer contract.

**Verified:** Synthetic PG17 preflight, shell syntax and read-only scan pass. No primary-key DDL is implemented; nullability/consumer/replication/owner decision remains required.

**Source:** `integration/prepared-security-20261027/007_publish_receipt_primary_key.sql`, `docs/security-publish-key-20261027.md`.

### DEL-006 — No versioned CI or deploy-policy configuration is present in the repository

**Status:** `source_fixed`.

Validation-only GitHub workflow uses full-SHA action pins and contents:read permissions, frozen install, type/test/format/build/audit/production-smoke gates, isolated Buildx OCI SBOM/provenance checks and non-root network-isolated liveness.

**Verified:** Local release policy and source checks pass. No exact-source hosted run/OCI artifact is claimed in this receipt; workflow contains no deployment/publication or secret references.

**Source:** `.github/workflows/security.yml`, `scripts/check-release-security.mjs`.

## Exact prepared SQL artifacts

`integration/prepared-maintenance-20261027/001_admin_trigger_search_paths.sql` — SHA256 `da0e0817ff65738c7665da5fe2ce0248cd5014848cfcbe3a77b4126079f3d201`, 11926bytes. **Not applied.**

`integration/prepared-maintenance-20261027/002_high_priority_fk_indexes.sql` — SHA256 `44c63070a9aea7954b2e4f9215eef3083111d9c0104a86fb200fed6d2c11e33b`, 12774bytes. **Not applied.**

`integration/prepared-maintenance-20261027/003_consolidate_duplicate_rls.sql` — SHA256 `80a849d4ccfe875f79925c921fb0de38ba4b5ec58f3a097fee47cef14498caf5`, 29395bytes. **Not applied.**

`integration/prepared-security-20261027/004_native_application_binding.sql` — SHA256 `8ceed766315fdd281239c2953751e158d304dce6e02fa96643eb96523e863793`, 55273bytes. **Not applied.**

`integration/prepared-security-20261027/005_remaining_fk_indexes.sql` — SHA256 `80713005e312d82ed814c72d6d22ba93d075d6ac60166fdbb3976a97698ff250`, 10570bytes. **Not applied.**

`integration/prepared-security-20261027/006_validate_source_constraints.sql` — SHA256 `c61a06b11ad8bf298226e2acf643259658f6bf96bedeb5d38f73395372d335ce`, 13578bytes. **Not applied.**

`integration/prepared-security-20261027/007_publish_receipt_primary_key.sql` — SHA256 `0cd206c8c7da747ea8cd00770814e11082154d48aba58ff882300595d800b310`, 9285bytes. **Not applied.**

## Reproduce without production access

Use the pinned Node22/pnpm10.34.5 toolchain and a local PostgreSQL17 binary directory. Outputs must be new private directories; no deployment DSN is accepted by the fixture tools.

```bash
pnpm install --frozen-lockfile
pnpm check
pnpm test
pnpm format:check
pnpm build
POSTGRES_BIN=/usr/lib/postgresql/17/bin python3 scripts/verify-enhancements.py /tmp/circles-security-evidence
python3 scripts/verify-production-runtime.py --output /tmp/circles-production-evidence
python3 scripts/test-rehearse-security-policies.py
python3 scripts/review-unused-indexes.test.py
python3 -m unittest discover -s skills/supabase-readonly-audit/scripts -p test_tools.py -v
```

The versioned GitHub workflow is validation-only with pinned actions and read permissions. It builds an OCI image with SPDX/SLSA attestations and checks non-root network-isolated liveness on a Docker-capable runner. Local source-policy/production-smoke success is not a hosted-run/OCI result. Any later remote result must name its exact source commit and run ID.

Complete machine-readable outcomes and current hashes are in [security-remediation-20261027.json](security-remediation-20261027.json). The older39-check PG16 receipt and superseded pre-version-guard SQL hashes remain historical, not receipts for the final drafts.
