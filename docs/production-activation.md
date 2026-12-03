# Circles standalone admin: production activation

## Current installation milestone

**Historical base-install receipt:** the exact approved bundle SHA256 `db5ba7c69e8b4e403359c8721c2aa7791e0b79c21245d82d2fae37855c5a44e5` was recorded as installed once as migration `20261027090357` on 27 October 2026. That receipt records eight administrator tables with FORCE RLS and zero native/runtime catalog-checker issues at the time. See `docs/approved-admin-installation-20261027.md`. **Do not rerun the first-install command for this milestone.**

**Branch-reported later-install history:** later the same day, a branch reported the four child foreign-key indexes, `circles_admin.review_handoffs`, `circles_admin.read_mobile_feature_settings()`, `circles_identity.provider_links`, and a `circles_admin_runtime` password. It also reported that no operator, MFA session, or deployment was created. These are not fresh current-catalog proof: a new owner-authorized catalog/readiness check is required before treating any of them as present. Feature toggles and `reportThreshold` stay unimplemented as mobile enforcement.

Still open are runtime-secret setup and verification, first-owner provisioning, approved identity mapping, MFA/provider-session validation, deployment, real-account activation, mobile activation, and CI gates.

## Selected source model

This standalone web panel targets only the current mobile app’s PostgreSQL `circles_app` model. The user selected that boundary on 24 October 2026. The Circles Supabase project is `vvclcsqletcxzoaayqzq`; its alternate `public`/`private` UUID models are excluded. Current pinned app source: `db15a9a3531ce3d7c126085b838f9d8607e4ae5c`, tree `d4e523ca72f70657ab19090a90a55c33c6e31511`; production/API/SQL inventory re-pinned at 85 capability IDs and 70 modules. The complete API/transport manifest is documented in `docs/app-admin-parity.md`.

The 27-table/eight-enum contract now comes from actual read-only Supabase metadata, including columns, types, defaults, varchar bounds, constraints, indexes and RLS. Initial parity comparison used metadata only. The approved admin migration is recorded by the historical receipt; post-install checks remain catalog-only, with no production application records queried. The runtime-password statement is branch-reported history, not proof that a runtime secret is configured. The host `CIRCLES_ADMIN_DATABASE_URL` is still a deployment secret and was not written into this repository. No mobile deployment or source-record mutation was performed.

## Ordered activation

First run `bash scripts/rehearse-admin.sh` against its disposable local cluster. Never supply a production DSN to this script. Review the source parity report and additive SQL with a database owner before activation.

The following first-install command is retained as the original runbook, **already completed for the approved hash above**. Future modified payloads require fresh approval; no repeat execution is needed now:

```sh
python3 scripts/build-security-bundle.py
psql "$OWNER_DSN" -v ON_ERROR_STOP=1 -f integration/circles-admin-security-install.sql
```

Review the regenerated bundle and its exact hash before approval or execution. The single outer transaction adds the separate control plane, dedicated runtime role, named native operations, Supabase session/RLS protection and additive executor sealing checks. Unsafe retained runtime or executor attributes/membership paths or executor function grants must abort before first-install grants and without partial commit. The prepared bundle now includes runtime/initial-owner sealing (`0005`) and the transaction-bound scoped-read helper (`0006`); it intentionally excludes optional handoff storage (`0004`) and the separately prepared feature reader. Branch history reports those two pieces as later separate migrations; an owner-authorized catalog/readiness check must confirm that report. Do not fold them back into this bundle. New hashes require new approval. Source mobile policies and append-only history remain intact. Split source-script execution is for disposable rehearsal only, not production activation. The application never automatically migrates. Older bundle approvals do not authorize a changed bundle.

Set the dedicated role’s password/rotation policy through approved secret management. Provision exactly one owner only with the schema-owner-only SQL routine `circles_admin.provision_initial_owner(uuid,text,text,text)` added by `0005`, using an explicitly approved existing source `circles_app.users.openId` (maximum 64 characters). The routine is inaccessible to runtime/API/executor roles, performs no source account creation/promotion, and permanently denies a second first-owner call. Existing owner records remain immutable. Do not use an older direct runtime INSERT template. There is no “first login becomes admin” behavior. Do not reuse the mobile runtime credential, database owner login or Supabase service-role key.

Configure only the dedicated database credential and the exact approved frontend origin in deployment secrets:

```text
CIRCLES_ADMIN_DATABASE_URL=postgresql://circles_admin_runtime:...@verified-host:5432/database
CIRCLES_ADMIN_FRONTEND_ORIGIN=https://admin.example.com
```

Circles Admin hosting supplies the standalone app’s identity, JWT signing and OAuth settings. Preserve those values: do not substitute the mobile app ID or signing secret. `DATABASE_URL`, MySQL starter/demo databases and Supabase client API keys are not the panel’s runtime connection path. TLS is certificate-verified using the bundled, fingerprint-checked Supabase CA; custom CAs require the existing explicit path/fingerprint settings.

## Native operations versus prototype desired states

Unsupported live `user.status`, `user.verify`, `circle.status`, `post.status`, `stream.end` and `report.resolve` are permanently retired with HTTP 410 before auth/database lookup or overlay/audit writes, regardless of `CIRCLES_ADMIN_ENFORCEMENT_READY`. Their shared/client-demo contracts remain for isolated demonstrations only. Live source changes must use supported named native operations and exact current source authority. The legacy flag is not an authorization to implement guessed mobile semantics. Feature-setting edits remain rejected until `CIRCLES_ADMIN_ENFORCEMENT_READY=true` and the app deployment has `CIRCLES_PLATFORM_SETTINGS_ENABLED=true`. The reader function is branch-reported as installed and requires the fresh owner-authorized check. This repository does not set those flags.

Native source operations use `POST /api/admin/native-action` and independently verified named-operation privileges. They derive the mobile user from the current session, check active operator/session authority and exact resource scope inside the transaction, and record immutable audit/idempotency evidence. Native circle administration still requires real source owner/moderator authority; a console role cannot impersonate a circle role.

Post removal through native moderation resolves the actual `moderationCases`/`moderationActions` lifecycle atomically. Until `integration/prepared-removal-hold-20261203/001_native_removal_hold.sql` is approved and applied it is irreversible and cascades related rows; after that it places a 90-day hold (`contentTakedowns`, `source = 'circle_moderation'`) that can be restored until the mobile purge deletes the post, and restore is refused once `"purgedAt"` is set. The old live report review overlay is retired; historical administrative overlay rows are not native case state. Stream force-end is disruptive and must perform source lifecycle/lease/signaling cleanup rather than write an overlay.

## Verification endpoints

Public, credential-free operational status is available at `/api/health` (liveness), `/api/ready` (coarse no-store configured connectivity) and `/api/admin/status`. The deployment probe uses bounded `SELECT 1`, single-flight and a 2.5-second cache; it returns only `{ready:boolean}` and is not schema, provider, role or resource authorization. Hosting configuration is not changed by this source update. All source data/metadata and mutation endpoints require a durable authorized operator session:

```text
GET /api/admin/session
GET /api/admin/readiness
GET /api/admin/snapshot
GET /api/admin/schema
GET /api/admin/data?table=users&offset=0&limit=25&q=
POST /api/admin/native-action
POST /api/admin/logout
```

The full-schema workspace distinguishes captured metadata from live introspection. Source readiness compares the selected contract rather than treating “server started” or “connection opened” as data readiness. Live Users/Circles/Content/Reports/Live and Data & schema provide server-backed historical search and pagination; Live Overview/Analytics do not use the legacy source snapshot or unscoped global series; approved source projections and aggregates are accessed only through the policy-governed workspace. Private/aggregate-only resources do not become raw-data browsers.

Mutation requests require the configured exact Origin, JSON Content-Type, `x-circles-admin: 1` and a UUID `x-request-id`. Logout revokes durable sessions. Session cookies use public-HTTPS cross-site Preview-compatible attributes; unprovisioned or revoked identities fail closed. Authentication remains separate from circle membership authority.

## Privacy and rollback

Messages/conversations, authentication fingerprints, signaling payloads, private onboarding/preferences, raw social graphs and upload locators are not exposed in a general browser. Moderation/detail scopes and analyst redaction are enforced server-side. Schema metadata is not a permission to read protected row values.

Do not drop `circles_admin` for routine rollback: it contains immutable audit and session-revocation history. Disable the deployment/revoke the dedicated login and unset its secret first. Destructive schema changes require their own retention/incident review.

Before claiming full live parity, verify the real approved origin/account, unprovisioned-account denial, current metadata readiness, exact native circle role checks, safe isolated mutation/retry behavior and durable logout revocation. Those production activation and real-account checks remain open until actually performed.

Current Phase 0/1 source and disposable-fixture validation is recorded in `docs/phase01/verification.md`; earlier historical test totals do not describe the current source. The base receipt records eight FORCE-RLS admin tables, while the runtime-password statement remains branch-reported until the fresh owner-authorized check. `CIRCLES_ADMIN_DATABASE_URL` is a deployment secret and is not stored in this repository. Native stream force-end additionally requires the linked mobile user to already be an approved platform administrator; never promote it automatically during bootstrap.

## Phase 0/1 source read authorization

Live Data & schema reads fail closed on source parity. Exact-circle resource pages, counts and home fields use one transaction/client with fresh current app-bound durable operator/provider authority, a parent-circle shared lock and resource membership revalidation before final projection. Structural readiness is cached for at most five seconds; actors/sessions/resource permissions are not cached. The boolean helper is schema-owner-owned, has an explicit search path and runtime-only EXECUTE; it grants no direct source UPDATE. The approved mobile removal path takes the parent lock first. Saved-view query normalization/readiness is included in current source parity closure; other Phase 2/3 operational/navigation follow-ups retain their separate acceptance status.
