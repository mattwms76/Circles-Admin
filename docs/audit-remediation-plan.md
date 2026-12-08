**Author:** Grok.

# Audit remediation plan — 5 December 2026

Scope: implement AUD-01 through AUD-17 from the codebase audit of `87a2ac8ff4b31c4d709077f4e4c792cce51a0c37`. Local source changes and isolated synthetic validation are authorized. Production configuration, SQL installation, operator provisioning, credential rotation, Git push and deployment are not part of this work.

## Shared contracts and invariants

- `shared/step-up-policy.ts` defines the four native actions requiring a fresh presented MFA token: suspension, reinstatement, post takedown and post restoration. Both frontend and backend must use it. It grants no actor/resource authority.
- Same operator/session/application binding, exact Origin/custom-header/JSON checks, durable logout revocation, resource locks, source roles, audit immutability and fail-closed validation remain independent requirements.
- Handoff and local-action request IDs bind canonical payloads. Identical authorized replays produce their original result; changed payloads are rejected before mutation. New mutations and new audit entries commit atomically.
- Native writes, including replay paths, enforce the approved callable capability/schema readiness contract server-side without falling back to legacy signatures. Revalidate actor/resource authority independently at the existing transaction boundary.
- Step-up requires a documented recent MFA authentication signal, not JWT refresh time or a recent non-MFA AMR entry. Provider claims not verified in a real account remain an explicit integration gate.
- Source authentication-loss handling clears account-scoped state consistently; sign-in and step-up failures must not masquerade as ordinary session expiry.
- Forwarding headers are not identity by themselves. Peer/client/aggregate quotas must preserve spoof resistance and work behind explicitly trusted proxies. The old permissive trust boolean must not silently become authority.
- Demo controls remain browser-local and never issue privileged API requests. Dirty settings protect all in-app navigation and preserve drafts on cancelled navigation.
- SQL installation history and the approved security bundle remain byte-identical. Prepared removal-hold SQL is rehearsed only in a fresh disposable PostgreSQL 17 cluster; fixture runners accept no deployment DSN.

## Implementation ownership

1. Backend integrity: AUD-01/AUD-11; review-handoffs and local service replay plus their tests.
2. Provider step-up: AUD-02; Supabase verifier, focused tests and documented provider contract.
3. Native readiness: AUD-03; native service/readiness enforcement and tests.
4. Frontend contracts: AUD-04/05/06; shared request/auth cleanup, native editor and hook tests.
5. HTTP safeguards: AUD-07/08; bounded CSP reporting, trusted proxy/client admission, parser ordering and tests.
6. UI semantics/workflows: AUD-12/13/14/17; demo handlers, navigation/drafts, ARIA semantics and account label plus tests.
7. Contrast: AUD-10; shared styles/tokens and rendered-contrast corrections, preserving theme/brand.
8. SQL/CI/runbooks: AUD-09/15/16; actual PostgreSQL lifecycle rehearsal, credential-free CI, up-to-date ordered commands and supported-settings guidance.

Parent owns router integration, this plan, final regression/build/browser/database validation and delivery. Each unit has exclusive edit paths; no worker owns Git commits, production services or migration execution. A single read-only integration reviewer checks cross-unit contracts after implementation.

## Acceptance evidence

Run current source/test/script TypeScript checks, full JavaScript/TypeScript and Python suites, formatting, production build, release-configuration checks, copied production-only no-database smoke, actual disposable PostgreSQL 17 rehearsals (including removal-hold install/rollback and audit/idempotency as feasible), and desktop/mobile light/dark browser accessibility checks. Keep failures and subsequent successful evidence distinct, outside Git. Verify unchanged immutable SQL hashes, fixture cleanup and final source diff.

Status and remaining real-provider/deployment gates will be recorded in the final remediation report. No passing local check certifies installed production SQL, live authentication, proxy topology, mobile enforcement or a deployment.

## Local implementation outcome

All AUD-01 through AUD-17 have local source/test/tooling changes. One focused integration review was completed; its routing, native-fixture, installer-order, cleanup and stale-MFA-comment issues were corrected. Actual PostgreSQL execution additionally identified the current durable-session identity migration prerequisite and missing synthetic cursor-signing material; those fixture-only gaps were corrected without changing installed/prepared SQL or production authentication requirements.

Current local evidence includes 1,165 Vitest tests in 110 files, the complete Python/policy suite, all three TypeScript scopes, formatting, release policy, build and a 14-assertion production-only no-DB smoke. The complete PostgreSQL 17.11 inventory passes, including actual concurrent settings request binding; handoff claim/release/assignment audit rollback and request reuse; runtime/executor/RLS boundaries; and 16 removal-hold install/lifecycle/rollback assertion groups. All rehearsal clusters were proven stopped and removed. The final 11-route × 2-viewport × 2-theme Chromium/axe sweep has no detected violations, JavaScript errors or document overflow; incomplete/manual accessibility checks remain outside this automated conclusion.

Sensitive live-write activation is **not approved** by these local results. Remaining gates are real signed-provider TOTP evidence, deployed trusted-proxy topology/edge limits, exact installed/source schema and privilege readiness, reconciliation of the historical approval hash with baseline installer bytes, and approved additive hold-schema/restoration-replay successors. Unapproved draft suspension/takedown and incompatible extended schemas deliberately fail closed. See `recent-mfa-contract.md`, `proxy-admission-contract.md`, `database-removal-hold-rehearsal.md` and the activation/deployment runbooks. No commit, push, deployment, production installation, account provisioning or production-data mutation was performed.
