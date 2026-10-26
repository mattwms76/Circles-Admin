# Circles Admin — six operator enhancements

Continue the existing standalone Circles Admin design, routing and private `circles_app` authorization model. This request implements exactly the six suggested enhancements; it does not authorize the unrelated P1 audit fixes, live installation, provider accounts, mobile feature activation or publication.

## Implementation and structure

- `server/admin/enhancement-auth.ts` provides fresh durable session/operator checks within control-plane transactions. Existing route assembly retains signed authentication, exact allowed Origin, JSON/custom-header CSRF controls and no-store responses.
- `shared/enhancements/` contains small bounded per-feature contracts; each feature has a dedicated server/client module and tests. Parent owns router assembly and integrations in existing management/data workspaces.
- Audit exports: owner/admin only; UTC review start/end and action filtering, stable `(created_at,id)` cursor, fixed export row cap, CSV injection prevention and immutable export-outcome audit. Existing moderator summary redaction remains unchanged.
- Saved views: browser-local preferences per mode/operator/role, at most 10; only name/table/query/scope/limit (not rows, notes, tokens or identities). Loading resets pagination and reuses current server permission checks; captured/demo views do not fabricate source data.
- Schema drift: stable sanitized issue codes, table/capability groups, read/write blockers and remediation guidance. Captured metadata stays distinguished from a live check. Never expose raw SQL/functions/secrets in the response.
- Sessions: self-only revoke-other-sessions preserving the current durable session. Owner/admin posture sees aggregate counts and expiry per already-provisioned operator only; no token/fingerprint/provider subject/IP fields. Recheck live role/provider revocation in transactions.
- Review handoffs: capped exact-circle claim/release of open source cases for already-provisioned operators with current native source authority. Assignment is advisory only, never a permission grant; resolution remains existing named one-case `moderation.resolve`. New additive private table migration is prepared and rehearsed, not installed in production.
- Accessibility: chart-data disclosures, keyboard-search/focus behavior, mobile navigation focus and stubbed DOM interaction coverage for navigation, forms and logout. Keep actual providers/customer data out of tests.

## Serving and dependencies

Preserve the existing Express/REST + Vite/React setup and port 3000. Use existing cookie/verified sessions, PostgreSQL least-privilege runtime and source-scoped helpers. Add official Testing Library and jsdom only as development dependencies for DOM tests. Existing coral/porcelain styling, brand assets and navigation remain; no decorative assets are needed.

The prepared enhancement migration is separate from the existing admin security installation. Missing new storage fails closed for handoffs and is disclosed by readiness. Production approval and live-account/native/provider proof remain open. Source-only verification uses credential-stripped commands, disposable Unix-socket PostgreSQL, actual service calls and stubbed HTTP/DOM seams. Save accepted source to the existing GitHub repository normally; auto-publication remains off.

## Phase 0 and Phase 1 — approved 26 October 2026

Extend the current Express/REST console and private mobile schema, retaining the existing UI design and six delivered enhancements. Phase 0 chooses the fail-closed read contract: live source data requires the same checked source-parity readiness used by manual Browse; deployment `/api/ready` is a separate coarse, no-store configuration/connectivity signal and `/api/health` remains liveness-only. Cached structural readiness must never substitute for fresh actor/session/resource authority.

Phase 1 owns six bounded areas: runtime/initial-owner sealing, transaction-bound scoped reads, unsupported legacy-action retirement, exact handoff RLS readiness, six-digit audit as-of preservation, and app-bound session posture/revocation. Use new additive migrations `0005_admin_runtime_boundary.sql` and `0006_admin_scoped_read_authority.sql`; do not rewrite migration history. Separate preflight runtime checks run before first-install grants. Narrow PostgreSQL SECURITY DEFINER boolean authorization/locking helpers may hold parent-circle locks without giving the runtime raw source UPDATE privileges; preserve the mobile parent-first lock contract and explicit session/provider/app checks. Initial owner provisioning is schema-owner-only, not a runtime or API endpoint.

Parent owns route/server assembly, readiness probing, installation bundle/rehearsal wiring, test execution, Phase 2/3 detail documents and final review/save. Exclusive workers own each Phase 1 module plus focused tests. Keep Phase 2 saved-view/diagnostic/cursor and Phase 3 navigation/traffic/shutdown fixes deferred; rerun their known repro tests and report expected remaining failures rather than silently implementing them. Source/fixture verification does not authorize live Supabase SQL, real accounts, feature opt-in or deployment.
